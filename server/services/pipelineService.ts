import fs from 'node:fs';
import path from 'node:path';
import {
  createPart3PendingStages,
  getProjectArtifactDir,
  getProjectById,
  resolveSafeProjectArtifactPath,
  resolveSafeUploadPath,
  updateProject,
} from '../storage/projectStorage.ts';
import type {
  PipelineStageId,
  PipelineStageState,
  PipelineStageStatus,
  RecapProject,
  RecapSegment,
} from '../types.ts';
import {
  MAX_SAFE_DIALOGUE_ATEMPO,
  applySafeAudioTempoToWav,
  assembleVoiceoverTimelineWav,
  extractAudioForTranscription,
  renderRecapVideo,
} from './ffmpegService.ts';
import {
  condenseBurmeseSegmentWithGroq,
  generateBurmeseRecapSegments,
  understandMovieStoryWithGroq,
} from './groqRecapService.ts';
import {writeSubtitlesSrtFile} from './subtitleService.ts';
import {transcribeAudioWithAssemblyAi} from './transcriptionService.ts';
import {
  getNaraModelStatus,
  synthesizeBurmeseSpeechToWav,
} from './ttsService.ts';

const runningJobs = new Set<string>();

export function isProjectProcessing(projectId: string): boolean {
  return runningJobs.has(projectId);
}

function updateStageList(
  stages: PipelineStageState[],
  stageId: PipelineStageId,
  status: PipelineStageStatus,
  detail: string,
  progressCurrent?: number,
  progressTotal?: number,
): PipelineStageState[] {
  return stages.map((stage) =>
    stage.id === stageId
      ? {
          ...stage,
          status,
          detail,
          progressCurrent,
          progressTotal,
        }
      : stage,
  );
}

function freshStagesForRun(): PipelineStageState[] {
  return [
    {
      id: 'upload',
      label: 'Uploading video',
      status: 'completed',
      detail: 'Original video verified in workspace.',
    },
    {
      id: 'extract_audio',
      label: 'Extracting audio',
      status: 'pending',
      detail: 'Queued for FFmpeg audio extraction.',
    },
    {
      id: 'transcribe',
      label: 'Transcribing movie',
      status: 'pending',
      detail: 'Queued for AssemblyAI transcription.',
    },
    {
      id: 'understand_story',
      label: 'Filtering character dialogue',
      status: 'pending',
      detail: 'Queued for Groq dialogue identification and timestamp verification.',
    },
    {
      id: 'generate_recap',
      label: 'Translating everyday Burmese dialogue',
      status: 'pending',
      detail: 'Queued for natural conversational Myanmar dialogue translation.',
    },
    {
      id: 'generate_voiceover',
      label: 'Generating Nara Mini voiceover',
      status: 'pending',
      detail: 'Queued for Nara Mini v1 audio synthesis.',
    },
    {
      id: 'create_subtitles',
      label: 'Creating subtitles',
      status: 'pending',
      detail: 'Queued for measured-timing SRT subtitle creation.',
    },
    ...createPart3PendingStages(),
  ];
}

async function executePart3RenderStages(params: {
  projectId: string;
  initialStages: PipelineStageState[];
  setCurrentStage: (stage: PipelineStageId) => void;
}): Promise<void> {
  const {projectId, setCurrentStage} = params;
  let stages = [...params.initialStages];

  const commit = (patch: Partial<RecapProject>) => {
    updateProject(projectId, patch);
  };

  const project = getProjectById(projectId);
  if (!project) {
    throw new Error('Project not found.');
  }

  const videoPath = resolveSafeUploadPath(project.storedFilename);
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error('Original uploaded video file is missing.');
  }

  const voiceoverPath = resolveSafeProjectArtifactPath(
    projectId,
    project.combinedVoiceoverPath,
  );
  if (!voiceoverPath || !fs.existsSync(voiceoverPath)) {
    throw new Error(
      'Synchronized Nara Mini v1 voiceover track is missing. Please re-run the recap pipeline.',
    );
  }

  const artifactDir = getProjectArtifactDir(projectId);
  const subtitleFilePath = path.join(artifactDir, 'subtitles.srt');
  if (project.segments.length > 0) {
    writeSubtitlesSrtFile(project.segments, subtitleFilePath);
  }

  const finalMp4Path = path.join(artifactDir, 'final_recap.mp4');
  const stageOrder: Array<
    'prepare_video' | 'sync_voiceover' | 'render_subtitles' | 'encode_mp4' | 'validate_mp4'
  > = [
    'prepare_video',
    'sync_voiceover',
    'render_subtitles',
    'encode_mp4',
    'validate_mp4',
  ];

  let activeStageIndex = -1;

  const validated = await renderRecapVideo({
    inputVideoPath: videoPath,
    voiceoverAudioPath: voiceoverPath,
    segments: project.segments,
    subtitleSrtPath: subtitleFilePath,
    subtitlesEnabled: project.settings.subtitlesEnabled,
    subtitleFontSize: project.settings.subtitleFontSize,
    subtitleColor: project.settings.subtitleColor,
    outputPath: finalMp4Path,
    onStageProgress: (stageId, detail, progressCurrent, progressTotal) => {
      setCurrentStage(stageId);
      const nextIdx = stageOrder.indexOf(stageId);

      // Mark any prior Part 3 stages as completed when advancing
      for (let idx = 0; idx < nextIdx; idx++) {
        const prevId = stageOrder[idx];
        const prevObj = stages.find((s) => s.id === prevId);
        if (prevObj && prevObj.status !== 'completed') {
          stages = updateStageList(
            stages,
            prevId,
            'completed',
            prevObj.detail,
            prevObj.progressCurrent,
            prevObj.progressTotal,
          );
        }
      }

      if (nextIdx > activeStageIndex) {
        activeStageIndex = nextIdx;
      }

      stages = updateStageList(
        stages,
        stageId,
        'in_progress',
        detail,
        progressCurrent,
        progressTotal,
      );

      commit({
        status: 'rendering',
        statusNote: detail,
        pipelineStages: stages,
      });
    },
  });

  // Mark validate_mp4 and any earlier render stages completed
  stages = updateStageList(
    stages,
    'validate_mp4',
    'completed',
    `Validated ${validated.width}x${validated.height} MP4 (${validated.videoCodec.toUpperCase()} / ${validated.audioCodec.toUpperCase()}, ${validated.durationSeconds.toFixed(1)}s).`,
  );

  // Clean up temporary transcription extraction WAV safely after final MP4 validation succeeds
  const extractedPath = resolveSafeProjectArtifactPath(
    projectId,
    project.extractedAudioPath,
  );
  if (extractedPath && fs.existsSync(extractedPath)) {
    try {
      fs.unlinkSync(extractedPath);
    } catch {
      // ignore non-critical temp cleanup error
    }
  }

  const conflictCount = project.segments.filter((s) => s.timingConflict).length;

  commit({
    status: 'completed',
    statusNote:
      conflictCount > 0
        ? `Final MP4 rendered and validated (${validated.durationSeconds.toFixed(1)}s). ${conflictCount} segment(s) had timeline overflow notices.`
        : `Final MP4 rendered and validated (${validated.width}x${validated.height}, ${validated.durationSeconds.toFixed(1)}s). Ready to preview and download.`,
    finalMp4Path,
    finalMp4Url: `/api/projects/${projectId}/final-video`,
    finalDownloadUrl: `/api/projects/${projectId}/download`,
    finalVideoDurationSeconds: validated.durationSeconds,
    finalFileSize: validated.fileSize,
    finalWidth: validated.width,
    finalHeight: validated.height,
    finalVideoCodec: validated.videoCodec,
    finalAudioCodec: validated.audioCodec,
    extractedAudioPath: null,
    subtitleFilePath,
    subtitleUrl: `/api/projects/${projectId}/subtitles`,
    errorMessage: null,
    pipelineStages: stages,
  });
}

export async function runRecapPipelinePart2(projectId: string): Promise<void> {
  if (runningJobs.has(projectId)) {
    return;
  }

  const initial = getProjectById(projectId);
  if (!initial) {
    return;
  }

  runningJobs.add(projectId);

  let stages = freshStagesForRun();
  let currentStage: PipelineStageId = 'extract_audio';

  const commit = (patch: Partial<RecapProject>) => {
    updateProject(projectId, patch);
  };

  try {
    const videoPath = resolveSafeUploadPath(initial.storedFilename);
    if (!videoPath || !fs.existsSync(videoPath)) {
      throw new Error('Uploaded source video file could not be found on server.');
    }

    const artifactDir = getProjectArtifactDir(projectId);
    const extractedAudioPath = path.join(artifactDir, 'extracted_audio.wav');
    const segmentsDir = path.join(artifactDir, 'segments');
    const combinedVoiceoverPath = path.join(artifactDir, 'voiceover_timeline.wav');
    const subtitleFilePath = path.join(artifactDir, 'subtitles.srt');

    // Stage 2: Extract audio with FFmpeg
    currentStage = 'extract_audio';
    stages = updateStageList(
      stages,
      'extract_audio',
      'in_progress',
      'Extracting mono 16kHz audio track with FFmpeg...',
    );
    commit({
      status: 'extracting_audio',
      statusNote: 'Extracting movie audio track...',
      errorMessage: null,
      pipelineStages: stages,
    });

    await extractAudioForTranscription(videoPath, extractedAudioPath);
    stages = updateStageList(
      stages,
      'extract_audio',
      'completed',
      'Audio track extracted successfully.',
    );
    commit({
      extractedAudioPath,
      pipelineStages: stages,
    });

    // Stage 3: Transcribe with AssemblyAI
    currentStage = 'transcribe';
    stages = updateStageList(
      stages,
      'transcribe',
      'in_progress',
      'Uploading audio to AssemblyAI and waiting for timestamped transcript...',
    );
    commit({
      status: 'transcribing',
      statusNote: 'Transcribing movie dialogue with AssemblyAI...',
      pipelineStages: stages,
    });

    const transcript = await transcribeAudioWithAssemblyAi(extractedAudioPath);
    stages = updateStageList(
      stages,
      'transcribe',
      'completed',
      `Transcribed ${transcript.utterances.length} dialogue utterances (${transcript.words.length} words).`,
    );
    commit({
      transcript,
      pipelineStages: stages,
    });

    // Stage 4: Dialogue identification & timestamp filtering with Groq
    currentStage = 'understand_story';
    stages = updateStageList(
      stages,
      'understand_story',
      'in_progress',
      'Identifying spoken character dialogue and excluding non-dialogue audio...',
    );
    commit({
      status: 'understanding',
      statusNote: 'Filtering original character dialogue with Groq...',
      pipelineStages: stages,
    });

    const latestProject = getProjectById(projectId) ?? initial;
    const storyPlan = await understandMovieStoryWithGroq({
      transcript,
      durationSeconds: latestProject.durationSeconds,
    });

    const filterDetail =
      storyPlan.excludedNonDialogueCount > 0
        ? `Isolated ${storyPlan.plannedSegments.length} dialogue segment(s) (excluded ${storyPlan.excludedNonDialogueCount} non-dialogue utterance(s)).`
        : `Isolated ${storyPlan.plannedSegments.length} spoken character dialogue segment(s).`;

    stages = updateStageList(
      stages,
      'understand_story',
      'completed',
      filterDetail,
    );
    commit({
      storySummary: storyPlan.storySummary,
      pipelineStages: stages,
    });

    // Stage 5: Natural everyday Burmese dialogue translation with Groq
    currentStage = 'generate_recap';
    stages = updateStageList(
      stages,
      'generate_recap',
      'in_progress',
      `Translating ${storyPlan.plannedSegments.length} dialogue segment(s) into everyday spoken Burmese...`,
    );
    commit({
      status: 'scripting',
      statusNote: 'Translating character dialogue into natural everyday Burmese...',
      pipelineStages: stages,
    });

    const recapSegments = await generateBurmeseRecapSegments({
      storySummary: storyPlan.storySummary,
      plannedSegments: storyPlan.plannedSegments,
    });

    stages = updateStageList(
      stages,
      'generate_recap',
      'completed',
      `Translated ${recapSegments.length} Burmese dialogue segment(s).`,
    );
    commit({
      segments: recapSegments,
      pipelineStages: stages,
    });

    // Stage 6: Nara Mini v1 voiceover + exact original-dialogue timeline synchronization
    currentStage = 'generate_voiceover';
    const modelStatus = getNaraModelStatus();
    if (!modelStatus.available) {
      throw new Error(`Nara Mini v1 unavailable: ${modelStatus.detail}`);
    }

    const selectedVoiceId = latestProject.settings.voiceId;
    const userSpeechSpeed = latestProject.settings.speechSpeed || 1.0;
    stages = updateStageList(
      stages,
      'generate_voiceover',
      'in_progress',
      `Loading Nara Mini v1 (${selectedVoiceId}) and dubbing dialogue segments...`,
      0,
      recapSegments.length,
    );
    commit({
      status: 'synthesizing',
      statusNote: `Generating Nara Mini v1 Burmese dialogue (${selectedVoiceId})...`,
      pipelineStages: stages,
    });

    const synthesizedSegments: RecapSegment[] = [];
    let cursorSeconds = 0;

    for (let i = 0; i < recapSegments.length; i++) {
      const seg = recapSegments[i];
      const segAudioPath = path.join(segmentsDir, `segment_${i + 1}.wav`);
      const originalDurationSeconds =
        Math.round(Math.max(0.1, seg.sourceEndSeconds - seg.sourceStartSeconds) * 1000) / 1000;

      const targetStart = Math.max(seg.sourceStartSeconds, cursorSeconds);
      const windowEnd = Math.max(targetStart + 0.15, seg.sourceEndSeconds);
      const maxWindowDuration =
        Math.round(Math.max(0.15, windowEnd - targetStart) * 1000) / 1000;
      const pauseForWindow = originalDurationSeconds >= 10 ? 0.3 : 0.18;

      let currentText = seg.burmeseText;
      let rewriteAttempts = 0;
      let compressionRatioApplied: number | null = null;
      let synth = await synthesizeBurmeseSpeechToWav({
        voiceId: selectedVoiceId,
        text: currentText,
        outputPath: segAudioPath,
        speechSpeed: userSpeechSpeed,
        interSentencePauseSeconds: pauseForWindow,
      });

      // Step 7.1–7.6: If voiceover exceeds original dialogue window, rewrite concisely & re-measure (up to 2 attempts)
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (synth.durationSeconds <= maxWindowDuration + 0.05) {
          break;
        }
        try {
          const targetRewriteMax = Math.max(
            0.5,
            Math.round(maxWindowDuration * 0.9 * 100) / 100,
          );
          const condensed = await condenseBurmeseSegmentWithGroq({
            originalTranscript: seg.originalTranscript,
            currentBurmeseText: currentText,
            targetMaxSeconds: targetRewriteMax,
            currentDurationSeconds: synth.durationSeconds,
            attempt,
          });
          if (condensed && condensed !== currentText) {
            rewriteAttempts++;
            currentText = condensed;
            synth = await synthesizeBurmeseSpeechToWav({
              voiceId: selectedVoiceId,
              text: currentText,
              outputPath: segAudioPath,
              speechSpeed: userSpeechSpeed,
              interSentencePauseSeconds: 0.14,
            });
          } else {
            break;
          }
        } catch {
          break;
        }
      }

      // Step 7 mild safe time compression only within MAX_SAFE_DIALOGUE_ATEMPO (1.18x)
      if (synth.durationSeconds > maxWindowDuration + 0.05) {
        const neededTempo = synth.durationSeconds / maxWindowDuration;
        const effectiveTempo = userSpeechSpeed * neededTempo;
        if (
          neededTempo > 1.0 &&
          neededTempo <= MAX_SAFE_DIALOGUE_ATEMPO &&
          effectiveTempo <= MAX_SAFE_DIALOGUE_ATEMPO
        ) {
          try {
            const fitted = await applySafeAudioTempoToWav(
              segAudioPath,
              segAudioPath,
              neededTempo,
            );
            synth = {
              outputPath: fitted.outputPath,
              durationSeconds: fitted.durationSeconds,
              sampleCount: synth.sampleCount,
            };
            compressionRatioApplied = Math.round(effectiveTempo * 1000) / 1000;
          } catch {
            // Keep natural un-compressed synthesis if tempo helper fails
          }
        }
      }

      let timingConflict = false;
      let timingNote: string | null = null;
      if (synth.durationSeconds > maxWindowDuration + 0.08) {
        timingConflict = true;
        timingNote = `Burmese speech (${synth.durationSeconds.toFixed(2)}s) exceeds original dialogue window (${maxWindowDuration.toFixed(2)}s) after ${rewriteAttempts} concise rewrite(s) and exceeds safe ${MAX_SAFE_DIALOGUE_ATEMPO}x tempo limit.`;
      }

      const timelineStartSeconds = Math.round(targetStart * 1000) / 1000;
      const timelineEndSeconds =
        Math.round((timelineStartSeconds + synth.durationSeconds) * 1000) / 1000;
      cursorSeconds = timelineEndSeconds + 0.03;

      const updatedSeg: RecapSegment = {
        ...seg,
        originalDurationSeconds,
        burmeseText: currentText,
        timelineStartSeconds,
        timelineEndSeconds,
        audioDurationSeconds: synth.durationSeconds,
        audioFilePath: synth.outputPath,
        audioUrl: `/api/projects/${projectId}/segments/${encodeURIComponent(seg.id)}/audio`,
        timingConflict,
        timingNote,
        compressionRatioApplied,
        rewriteAttempts,
      };
      synthesizedSegments.push(updatedSeg);

      stages = updateStageList(
        stages,
        'generate_voiceover',
        'in_progress',
        `Synthesized segment ${i + 1} of ${recapSegments.length} (${synth.durationSeconds.toFixed(2)}s)...`,
        i + 1,
        recapSegments.length,
      );
      commit({
        segments: [...synthesizedSegments, ...recapSegments.slice(i + 1)],
        pipelineStages: stages,
      });
    }

    const assembledPath = await assembleVoiceoverTimelineWav(
      synthesizedSegments,
      combinedVoiceoverPath,
    );

    const conflictCount = synthesizedSegments.filter((s) => s.timingConflict).length;
    stages = updateStageList(
      stages,
      'generate_voiceover',
      'completed',
      conflictCount > 0
        ? `Generated ${synthesizedSegments.length} segments (${conflictCount} timing notice).`
        : `Generated ${synthesizedSegments.length} synchronized Nara Mini v1 audio segments.`,
      synthesizedSegments.length,
      synthesizedSegments.length,
    );
    commit({
      segments: synthesizedSegments,
      combinedVoiceoverPath: assembledPath,
      combinedVoiceoverUrl: assembledPath
        ? `/api/projects/${projectId}/voiceover`
        : null,
      pipelineStages: stages,
    });

    // Stage 7: Create Myanmar Unicode SRT subtitles from measured audio timings
    currentStage = 'create_subtitles';
    stages = updateStageList(
      stages,
      'create_subtitles',
      'in_progress',
      'Creating Myanmar Unicode SRT subtitles from measured audio timings...',
    );
    commit({
      status: 'subtitling',
      statusNote: 'Generating Myanmar Unicode SRT subtitles...',
      pipelineStages: stages,
    });

    const srtResult = writeSubtitlesSrtFile(synthesizedSegments, subtitleFilePath);
    stages = updateStageList(
      stages,
      'create_subtitles',
      'completed',
      `Created UTF-8 Myanmar SRT (${srtResult.cueCount} timed cues).`,
    );

    commit({
      status: 'ready_for_render',
      statusNote: 'Voiceover & SRT ready. Proceeding to final MP4 rendering...',
      subtitleFilePath: srtResult.outputSrtPath,
      subtitleUrl: `/api/projects/${projectId}/subtitles`,
      errorMessage: null,
      pipelineStages: stages,
    });

    // Part 3: Render, burn Myanmar Unicode subtitles, encode MP4, and validate with FFprobe
    await executePart3RenderStages({
      projectId,
      initialStages: stages,
      setCurrentStage: (stage) => {
        currentStage = stage;
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Pipeline execution failed.';
    const isBlocked =
      currentStage === 'generate_voiceover' &&
      /insufficient|not loaded|unavailable|onnx/i.test(message);

    const currentProject = getProjectById(projectId);
    const baseStages = currentProject?.pipelineStages ?? stages;
    const failedStages = updateStageList(
      baseStages,
      currentStage,
      isBlocked ? 'blocked' : 'failed',
      message,
    );

    commit({
      status: isBlocked ? 'blocked' : 'error',
      statusNote: message,
      errorMessage: message,
      pipelineStages: failedStages,
    });
  } finally {
    runningJobs.delete(projectId);
  }
}

export async function runRenderPipelinePart3Only(projectId: string): Promise<void> {
  if (runningJobs.has(projectId)) {
    return;
  }

  const initial = getProjectById(projectId);
  if (!initial) {
    return;
  }

  runningJobs.add(projectId);
  let currentStage: PipelineStageId = 'prepare_video';

  const part2Stages = initial.pipelineStages.slice(0, 7);
  const resetStages: PipelineStageState[] = [
    ...part2Stages,
    ...createPart3PendingStages(),
  ];

  updateProject(projectId, {
    status: 'rendering',
    statusNote: 'Preparing final MP4 render...',
    errorMessage: null,
    pipelineStages: resetStages,
  });

  try {
    await executePart3RenderStages({
      projectId,
      initialStages: resetStages,
      setCurrentStage: (stage) => {
        currentStage = stage;
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Final MP4 rendering failed.';
    const latest = getProjectById(projectId);
    const baseStages = latest?.pipelineStages ?? resetStages;
    const failedStages = updateStageList(baseStages, currentStage, 'failed', message);
    updateProject(projectId, {
      status: 'error',
      statusNote: message,
      errorMessage: message,
      pipelineStages: failedStages,
    });
  } finally {
    runningJobs.delete(projectId);
  }
}


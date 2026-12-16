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
      label: 'Understanding movie story',
      status: 'pending',
      detail: 'Queued for Groq chronological story analysis.',
    },
    {
      id: 'generate_recap',
      label: 'Generating Burmese recap',
      status: 'pending',
      detail: 'Queued for spoken Burmese recap generation.',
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

    // Stage 4: Story understanding with Groq
    currentStage = 'understand_story';
    stages = updateStageList(
      stages,
      'understand_story',
      'in_progress',
      'Analyzing chronological story flow and grouping scenes with Groq...',
    );
    commit({
      status: 'understanding',
      statusNote: 'Understanding movie story and scene order with Groq...',
      pipelineStages: stages,
    });

    const latestProject = getProjectById(projectId) ?? initial;
    const storyPlan = await understandMovieStoryWithGroq({
      transcript,
      durationSeconds: latestProject.durationSeconds,
    });

    stages = updateStageList(
      stages,
      'understand_story',
      'completed',
      `Grouped transcript into ${storyPlan.plannedSegments.length} chronological story segments.`,
    );
    commit({
      storySummary: storyPlan.storySummary,
      pipelineStages: stages,
    });

    // Stage 5: Burmese recap generation with Groq
    currentStage = 'generate_recap';
    stages = updateStageList(
      stages,
      'generate_recap',
      'in_progress',
      `Writing conversational Myanmar recap for ${storyPlan.plannedSegments.length} segments...`,
    );
    commit({
      status: 'scripting',
      statusNote: 'Generating natural spoken Burmese recap...',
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
      `Generated ${recapSegments.length} Burmese recap segments.`,
    );
    commit({
      segments: recapSegments,
      pipelineStages: stages,
    });

    // Stage 6: Nara Mini v1 voiceover + FFprobe timing verification
    currentStage = 'generate_voiceover';
    const modelStatus = getNaraModelStatus();
    if (!modelStatus.available) {
      throw new Error(`Nara Mini v1 unavailable: ${modelStatus.detail}`);
    }

    const selectedVoiceId = latestProject.settings.voiceId;
    stages = updateStageList(
      stages,
      'generate_voiceover',
      'in_progress',
      `Loading Nara Mini v1 (${selectedVoiceId}) and synthesizing Burmese segments...`,
      0,
      recapSegments.length,
    );
    commit({
      status: 'synthesizing',
      statusNote: `Synthesizing Myanmar voiceover with Nara Mini v1 (${selectedVoiceId})...`,
      pipelineStages: stages,
    });

    const synthesizedSegments: RecapSegment[] = [];
    let cursorSeconds = 0;

    for (let i = 0; i < recapSegments.length; i++) {
      const seg = recapSegments[i];
      const nextSeg = recapSegments[i + 1];
      const segAudioPath = path.join(segmentsDir, `segment_${i + 1}.wav`);

      let currentText = seg.burmeseText;
      let synth = await synthesizeBurmeseSpeechToWav({
        voiceId: selectedVoiceId,
        text: currentText,
        outputPath: segAudioPath,
      });

      const targetStart = Math.max(seg.sourceStartSeconds, cursorSeconds);
      const sourceSpan = Math.max(2, seg.sourceEndSeconds - seg.sourceStartSeconds);
      const availableUntilNext = nextSeg
        ? Math.max(sourceSpan, nextSeg.sourceStartSeconds - targetStart)
        : Math.max(sourceSpan, (latestProject.durationSeconds || seg.sourceEndSeconds) - targetStart);

      let timingConflict = false;
      let timingNote: string | null = null;

      // If generated Burmese speech is noticeably longer than available window, try condensing once
      if (synth.durationSeconds > availableUntilNext + 1.0 && availableUntilNext >= 2.0) {
        try {
          const condensed = await condenseBurmeseSegmentWithGroq({
            originalTranscript: seg.originalTranscript,
            currentBurmeseText: currentText,
            targetMaxSeconds: Math.max(1.8, Math.round((availableUntilNext - 0.3) * 10) / 10),
            currentDurationSeconds: synth.durationSeconds,
          });
          if (condensed && condensed !== currentText) {
            currentText = condensed;
            synth = await synthesizeBurmeseSpeechToWav({
              voiceId: selectedVoiceId,
              text: currentText,
              outputPath: segAudioPath,
            });
          }
        } catch {
          // Keep original synthesis if condensing call fails
        }
      }

      if (synth.durationSeconds > availableUntilNext + 1.0) {
        timingConflict = true;
        timingNote = `Speech (${synth.durationSeconds.toFixed(2)}s) exceeds source window (${availableUntilNext.toFixed(2)}s); placed sequentially without overlap.`;
      }

      const timelineStartSeconds = Math.round(targetStart * 100) / 100;
      const timelineEndSeconds =
        Math.round((timelineStartSeconds + synth.durationSeconds) * 100) / 100;
      cursorSeconds = timelineEndSeconds + 0.15;

      const updatedSeg: RecapSegment = {
        ...seg,
        burmeseText: currentText,
        timelineStartSeconds,
        timelineEndSeconds,
        audioDurationSeconds: synth.durationSeconds,
        audioFilePath: synth.outputPath,
        audioUrl: `/api/projects/${projectId}/segments/${encodeURIComponent(seg.id)}/audio`,
        timingConflict,
        timingNote,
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


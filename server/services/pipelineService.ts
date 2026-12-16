import fs from 'node:fs';
import path from 'node:path';
import {
  getProjectArtifactDir,
  getProjectById,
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
  ];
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
      statusNote:
        'Part 2 complete: transcript, Burmese recap segments, Nara Mini v1 voiceover, and SRT subtitles are ready. Final MP4 video rendering is scheduled for Part 3.',
      subtitleFilePath: srtResult.outputSrtPath,
      subtitleUrl: `/api/projects/${projectId}/subtitles`,
      errorMessage: null,
      pipelineStages: stages,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Pipeline execution failed.';
    const isBlocked =
      currentStage === 'generate_voiceover' &&
      (/insufficient|not loaded|unavailable|onnx/i.test(message));

    stages = updateStageList(
      stages,
      currentStage,
      isBlocked ? 'blocked' : 'failed',
      message,
    );

    commit({
      status: isBlocked ? 'blocked' : 'error',
      statusNote: message,
      errorMessage: message,
      pipelineStages: stages,
    });
  } finally {
    runningJobs.delete(projectId);
  }
}

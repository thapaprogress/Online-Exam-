import type { AudioCaptureMode } from '../types';

export type TabAudioStatus =
  | 'connected'
  | 'mic_only'
  | 'missing_track'
  | 'iframe_blocked'
  | 'user_cancelled';

export interface ActiveAudioCapture {
  analyser: AnalyserNode;
  hasTabAudio: boolean;
  tabAudioStatus: TabAudioStatus;
  warningMessage?: string;
  attachTabAudio: () => Promise<{
    attached: boolean;
    status: TabAudioStatus;
    message?: string;
  }>;
  getDisplayStream: () => MediaStream | null;
  stop: () => Promise<{ audioBlob: Blob | null; mimeType: string }>;
}

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
}

export async function listAudioInputDevices(): Promise<AudioInputDeviceOption[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
      }));
  } catch {
    return [];
  }
}

function downsampleTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === 16000) return input;
  const ratio = inputSampleRate / 16000;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    output[i] = count > 0 ? sum / count : 0;
  }
  return output;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const sample = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

interface DisplayCaptureAttempt {
  stream: MediaStream | null;
  status: TabAudioStatus;
  warningMessage?: string;
}

async function requestTabAudioStream(): Promise<DisplayCaptureAttempt> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    return {
      stream: null,
      status: 'iframe_blocked',
      warningMessage:
        'Browser tab audio capture is unavailable in this browser context. Open QuietCue directly in a standalone browser tab or select an audio loopback input.',
    };
  }

  let displayStream: MediaStream;
  try {
    // Attempt 1: Modern Chromium tab/system audio hints
    const chromiumConstraints: DisplayMediaStreamOptions & Record<string, unknown> = {
      video: {
        displaySurface: 'browser',
      } as MediaTrackConstraints,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      preferCurrentTab: false,
      selfBrowserSurface: 'exclude',
      systemAudio: 'include',
      surfaceSwitching: 'include',
    };

    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia(chromiumConstraints);
    } catch (firstErr) {
      const name = (firstErr as DOMException)?.name;
      // Attempt 2: Standard W3C constraints fallback for Firefox, Safari, and older browsers
      if (name === 'TypeError' || name === 'OverconstrainedError') {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
      } else {
        throw firstErr;
      }
    }

    if (displayStream.getAudioTracks().length > 0) {
      // IMPORTANT: Do NOT call videoTrack.stop() here!
      // Stopping the video track on a getDisplayMedia stream immediately terminates
      // the entire screen/tab capture session in Chrome, Edge, and Firefox, killing the audio track.
      // Instead, we feed ONLY displayStream.getAudioTracks() into AudioContext and never render or record video.
      return {
        stream: displayStream,
        status: 'connected',
      };
    }

    // No audio track was shared — clean up the unused video-only stream
    for (const track of displayStream.getTracks()) track.stop();

    return {
      stream: null,
      status: 'missing_track',
      warningMessage:
        'No tab audio track was included. Click "Attach Tab Audio", choose your meeting tab or screen, and check "Also share tab/system audio".',
    };
  } catch (err) {
    const error = err as DOMException | Error;
    const msg = (error?.message || '').toLowerCase();
    const isEmbedded = window.self !== window.top;
    const isPolicyBlocked =
      msg.includes('permissions policy') ||
      msg.includes('display-capture') ||
      msg.includes('disallowed') ||
      (error?.name === 'NotAllowedError' &&
        isEmbedded &&
        !msg.includes('cancel') &&
        !msg.includes('denied by user') &&
        !msg.includes('permission denied'));

    if (isPolicyBlocked) {
      return {
        stream: null,
        status: 'iframe_blocked',
        warningMessage:
          'This embedded preview frame restricts browser tab audio capture. Open QuietCue directly in its own browser tab (copy URL on the right) for dual Mic + Tab audio, or continue with Mic Only.',
      };
    }

    return {
      stream: null,
      status: 'user_cancelled',
      warningMessage:
        'Tab audio picker was dismissed. Continuing with microphone — click "Attach Tab Audio" anytime during the call to connect your meeting tab.',
    };
  }
}

function computeRms(samples: Float32Array): number {
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / (samples.length || 1));
}

export async function startDualAudioCapture(params: {
  mode: AudioCaptureMode;
  deviceId?: string;
  onMicPcmChunk: (base64Pcm16k: string) => void;
  onTabPcmChunk: (base64Pcm16k: string) => void;
  onInterviewerSpeechChange?: (speaking: boolean) => void;
  onAudioLevels?: (levels: { mic: number; tab: number }) => void;
  onTabTrackEnded?: () => void;
  onDisplayStreamChange?: (stream: MediaStream | null) => void;
}): Promise<ActiveAudioCapture> {
  let tabStream: MediaStream | null = null;
  let hasTabAudio = false;
  let tabAudioStatus: TabAudioStatus = 'mic_only';
  let warningMessage: string | undefined;

  // CRITICAL: Request getDisplayMedia FIRST while the button click's user activation is still hot!
  if (params.mode === 'mic_and_tab') {
    const tabAttempt = await requestTabAudioStream();
    tabStream = tabAttempt.stream;
    hasTabAudio = Boolean(tabStream);
    tabAudioStatus = tabAttempt.status;
    warningMessage = tabAttempt.warningMessage;
  }

  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    ...(params.deviceId ? { deviceId: { exact: params.deviceId } } : {}),
  };

  let micStream: MediaStream;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
  } catch (err) {
    if (tabStream) {
      for (const track of tabStream.getTracks()) track.stop();
    }
    throw err;
  }

  const audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const mixNode = audioCtx.createGain();
  mixNode.gain.value = 1.0;

  const micSource = audioCtx.createMediaStreamSource(micStream);
  micSource.connect(mixNode);

  // Silent sink keeps ScriptProcessors active without creating microphone feedback echo
  const silentSink = audioCtx.createGain();
  silentSink.gain.value = 0;
  silentSink.connect(audioCtx.destination);

  let stopped = false;

  // Client-side RMS Voice Activity Detector (VAD) for interviewer speech end-pointing (~900ms silence)
  let isInterviewerSpeaking = false;
  let silenceSinceMs = 0;
  let lastMicLevel = 0;
  let lastTabLevel = 0;
  let lastLevelEmitAt = 0;

  const emitLevels = (micRms?: number, tabRms?: number) => {
    if (!params.onAudioLevels) return;
    if (typeof micRms === 'number') lastMicLevel = Math.min(1, micRms * 10);
    if (typeof tabRms === 'number') lastTabLevel = Math.min(1, tabRms * 10);
    const now = performance.now();
    if (now - lastLevelEmitAt >= 90) {
      lastLevelEmitAt = now;
      params.onAudioLevels({ mic: lastMicLevel, tab: hasTabAudio ? lastTabLevel : 0 });
    }
  };

  const resetVad = () => {
    silenceSinceMs = 0;
    if (isInterviewerSpeaking) {
      isInterviewerSpeaking = false;
      params.onInterviewerSpeechChange?.(false);
    }
  };

  const evaluateVadFrame = (samples: Float32Array) => {
    const rms = computeRms(samples);
    const now = performance.now();

    if (rms > 0.015) {
      silenceSinceMs = 0;
      if (!isInterviewerSpeaking) {
        isInterviewerSpeaking = true;
        params.onInterviewerSpeechChange?.(true);
      }
    } else if (rms < 0.012 && isInterviewerSpeaking) {
      if (silenceSinceMs === 0) {
        silenceSinceMs = now;
      } else if (now - silenceSinceMs >= 900) {
        isInterviewerSpeaking = false;
        silenceSinceMs = 0;
        params.onInterviewerSpeechChange?.(false);
      }
    }
  };

  // Dedicated Microphone PCM stream (Candidate channel when tab audio is connected; mixed otherwise)
  const micProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
  micSource.connect(micProcessor);
  micProcessor.connect(silentSink);

  micProcessor.onaudioprocess = (event) => {
    if (stopped) return;
    const channelData = event.inputBuffer.getChannelData(0);
    const rms = computeRms(channelData);
    emitLevels(rms, undefined);
    if (!hasTabAudio) {
      evaluateVadFrame(channelData);
    }
    const pcm16k = downsampleTo16k(channelData, audioCtx.sampleRate);
    params.onMicPcmChunk(float32ToPcm16Base64(pcm16k));
  };

  // Dedicated Browser Tab PCM stream (Isolated Interviewer channel)
  let tabSource: MediaStreamAudioSourceNode | null = null;
  let tabProcessor: ScriptProcessorNode | null = null;

  const disconnectTabNodes = () => {
    if (tabProcessor) {
      try {
        tabProcessor.onaudioprocess = null;
        tabProcessor.disconnect();
      } catch {
        // Ignore
      }
      tabProcessor = null;
    }
    if (tabSource) {
      try {
        tabSource.disconnect();
      } catch {
        // Ignore
      }
      tabSource = null;
    }
  };

  const connectTabStreamToMixer = (stream: MediaStream) => {
    disconnectTabNodes();
    if (tabStream && tabStream !== stream) {
      for (const track of tabStream.getTracks()) track.stop();
    }
    tabStream = stream;
    resetVad();

    // Extract ONLY audio tracks into a dedicated audio-only MediaStream for Web Audio routing
    const audioOnlyStream = new MediaStream(stream.getAudioTracks());
    tabSource = audioCtx.createMediaStreamSource(audioOnlyStream);
    tabSource.connect(mixNode);

    tabProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
    tabSource.connect(tabProcessor);
    tabProcessor.connect(silentSink);

    tabProcessor.onaudioprocess = (event) => {
      if (stopped) return;
      const channelData = event.inputBuffer.getChannelData(0);
      emitLevels(undefined, computeRms(channelData));
      evaluateVadFrame(channelData);
      const pcm16k = downsampleTo16k(channelData, audioCtx.sampleRate);
      params.onTabPcmChunk(float32ToPcm16Base64(pcm16k));
    };

    hasTabAudio = true;
    tabAudioStatus = 'connected';
    params.onDisplayStreamChange?.(stream);

    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.onended = () => {
        hasTabAudio = false;
        tabAudioStatus = 'user_cancelled';
        disconnectTabNodes();
        resetVad();
        // Clean up any remaining tracks on the ended display stream
        for (const t of stream.getTracks()) t.stop();
        tabStream = null;
        params.onDisplayStreamChange?.(null);
        params.onTabTrackEnded?.();
      };
    }
  };

  if (tabStream) {
    connectTabStreamToMixer(tabStream);
  }

  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.78;
  mixNode.connect(analyser);

  // Record mixed local audio blob for playback inside IndexedDB
  const recordDest = audioCtx.createMediaStreamDestination();
  mixNode.connect(recordDest);

  const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : '';

  const recordedChunks: Blob[] = [];
  let recorder: MediaRecorder | null = null;
  try {
    recorder = preferredMime
      ? new MediaRecorder(recordDest.stream, { mimeType: preferredMime })
      : new MediaRecorder(recordDest.stream);
    recorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        recordedChunks.push(evt.data);
      }
    };
    recorder.start(1000);
  } catch {
    recorder = null;
  }

  // Allow attaching/retrying browser tab audio live mid-session without interrupting recording
  const attachTabAudio = async () => {
    if (stopped) {
      return { attached: false, status: 'user_cancelled' as TabAudioStatus };
    }
    const attempt = await requestTabAudioStream();
    if (attempt.stream) {
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      connectTabStreamToMixer(attempt.stream);
      return { attached: true, status: 'connected' as TabAudioStatus };
    }
    return {
      attached: false,
      status: attempt.status,
      message: attempt.warningMessage,
    };
  };

  const stop = async (): Promise<{ audioBlob: Blob | null; mimeType: string }> => {
    if (stopped) {
      return { audioBlob: null, mimeType: preferredMime || 'audio/webm' };
    }
    stopped = true;
    resetVad();

    let audioBlob: Blob | null = null;
    if (recorder && recorder.state !== 'inactive') {
      audioBlob = await new Promise<Blob | null>((resolve) => {
        if (!recorder) {
          resolve(null);
          return;
        }
        recorder.onstop = () => {
          const mime = recorder?.mimeType || preferredMime || 'audio/webm';
          resolve(recordedChunks.length > 0 ? new Blob(recordedChunks, { type: mime }) : null);
        };
        try {
          recorder.stop();
        } catch {
          resolve(null);
        }
      });
    }

    try {
      micProcessor.onaudioprocess = null;
      micProcessor.disconnect();
      disconnectTabNodes();
      micSource.disconnect();
      mixNode.disconnect();
      analyser.disconnect();
      silentSink.disconnect();
    } catch {
      // Ignore disconnect errors
    }

    for (const track of micStream.getTracks()) track.stop();
    if (tabStream) {
      for (const track of tabStream.getTracks()) track.stop();
      tabStream = null;
      params.onDisplayStreamChange?.(null);
    }

    try {
      await audioCtx.close();
    } catch {
      // Ignore close errors
    }

    return {
      audioBlob,
      mimeType: audioBlob?.type || preferredMime || 'audio/webm',
    };
  };

  const getDisplayStream = () => {
    if (!tabStream) return null;
    const liveVideo = tabStream
      .getVideoTracks()
      .some((t) => t.readyState === 'live');
    return liveVideo ? tabStream : null;
  };

  return {
    analyser,
    hasTabAudio,
    tabAudioStatus,
    warningMessage,
    attachTabAudio,
    getDisplayStream,
    stop,
  };
}

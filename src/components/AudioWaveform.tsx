import { useEffect, useRef } from 'react';

interface AudioWaveformProps {
  analyser: AnalyserNode | null;
  isRecording: boolean;
}

export function AudioWaveform({ analyser, isRecording }: AudioWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const barCount = 36;
    const dataArray = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const render = () => {
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);
      const centerY = height / 2;

      if (analyser && dataArray && isRecording) {
        analyser.getByteFrequencyData(dataArray);
        const step = Math.max(1, Math.floor(dataArray.length / barCount));

        for (let i = 0; i < barCount; i++) {
          const raw = dataArray[Math.min(dataArray.length - 1, i * step)] / 255;
          const barHeight = Math.max(3, raw * (height - 4));
          const x = i * (barWidth + gap);
          const y = centerY - barHeight / 2;

          ctx.fillStyle = raw > 0.45 ? '#3B82F6' : 'rgba(148, 163, 184, 0.45)';
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, 1.5);
          ctx.fill();
        }
        rafId = requestAnimationFrame(render);
      } else {
        // Quiet studio idle baseline
        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
        for (let i = 0; i < barCount; i++) {
          const x = i * (barWidth + gap);
          ctx.beginPath();
          ctx.roundRect(x, centerY - 1.5, barWidth, 3, 1.5);
          ctx.fill();
        }
      }
    };

    render();
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [analyser, isRecording]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={28}
      className="h-7 w-[160px] sm:w-[200px] shrink-0"
      aria-label={isRecording ? 'Live audio input meter' : 'Audio input idle'}
    />
  );
}

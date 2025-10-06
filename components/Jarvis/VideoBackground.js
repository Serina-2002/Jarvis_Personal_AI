import { useEffect } from 'react';

export default function VideoBackground({ onVideoEnd }) {
  useEffect(() => {
    // Fallback: switch to main UI after 8 seconds
    const timer = setTimeout(() => {
      onVideoEnd();
    }, 8000);

    return () => clearTimeout(timer);
  }, [onVideoEnd]);

  return (
    <video
      autoPlay
      muted
      playsInline
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        objectFit: 'cover',
        zIndex: 1,
      }}
    >
      {/* ✅ THIS is where you add the source */}
      <source src="/jarvis-bg.mp4" type="video/mp4" />
      Your browser does not support the video tag.
    </video>
  );
}

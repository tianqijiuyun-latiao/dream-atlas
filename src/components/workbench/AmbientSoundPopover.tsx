import React, { useEffect, useRef, useState } from 'react';
import {
  AMBIENT_PRESETS,
  AmbientAudioState,
  AmbientPresetId,
  AmbientSoundEngine,
  createAmbientEngine
} from '../../core/ambientAudio';

const INITIAL_VOLUME = 0.45;

/**
 * Self-contained offline Web Audio ambient soundscape button and popover.
 * Owns its own engine ref and state so playback/volume changes never re-render parent views.
 */
export const AmbientSoundPopover: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const ambientEngineRef = useRef<AmbientSoundEngine | null>(null);
  const [ambientOpen, setAmbientOpen] = useState(false);
  const [ambientState, setAmbientState] = useState<AmbientAudioState>({
    activePreset: null,
    volume: INITIAL_VOLUME,
    isPlaying: false
  });

  useEffect(() => {
    return () => {
      ambientEngineRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!ambientOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setAmbientOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [ambientOpen]);

  const ensureAmbientEngine = () => {
    if (!ambientEngineRef.current) {
      ambientEngineRef.current = createAmbientEngine(INITIAL_VOLUME);
    }
    return ambientEngineRef.current;
  };

  const handleToggleAmbientPreset = (presetId: AmbientPresetId) => {
    const engine = ensureAmbientEngine();
    if (ambientState.isPlaying && ambientState.activePreset === presetId) {
      engine.stop();
    } else {
      engine.play(presetId, ambientState.volume);
    }
    setAmbientState({ ...engine.getState() });
  };

  const handleAmbientVolume = (vol: number) => {
    const engine = ensureAmbientEngine();
    engine.setVolume(vol);
    setAmbientState({ ...engine.getState(), volume: vol });
  };

  const handleMute = () => {
    ensureAmbientEngine().stop();
    setAmbientState(prev => ({ ...prev, isPlaying: false, activePreset: null }));
  };

  const activePresetName =
    AMBIENT_PRESETS.find(preset => preset.id === ambientState.activePreset)?.name ?? '播放中';

  return (
    <div ref={containerRef} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        type="button"
        className={`btn btn-sm ${ambientState.isPlaying ? 'btn-teal' : ''}`}
        onClick={() => setAmbientOpen(prev => !prev)}
        title="离线 Web Audio 写梦氛围白噪音"
      >
        {ambientState.isPlaying ? `🎧 ${activePresetName}` : '🎧 氛围音'}
      </button>

      {ambientOpen && (
        <div className="ambient-popover" onClick={e => e.stopPropagation()}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 8
            }}
          >
            <strong style={{ fontSize: 12.5 }}>🎧 离线沉浸写梦氛围音</strong>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setAmbientOpen(false)}
            >
              ✕
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
              marginBottom: 10
            }}
          >
            {AMBIENT_PRESETS.map(preset => {
              const active = ambientState.isPlaying && ambientState.activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-teal' : ''}`}
                  onClick={() => handleToggleAmbientPreset(preset.id)}
                  style={{ justifyContent: 'flex-start' }}
                  title={preset.description}
                >
                  <span>{preset.icon}</span>
                  <span>{preset.name}</span>
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
            <span className="muted">音量</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(ambientState.volume * 100)}
              onChange={e => handleAmbientVolume(Number(e.target.value) / 100)}
              style={{ flex: 1 }}
            />
            {ambientState.isPlaying && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleMute}>
                静音
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

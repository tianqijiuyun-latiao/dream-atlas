import React, { useState } from 'react';

interface VaultLockOverlayProps {
  open: boolean;
  onUnlock: (pin: string) => Promise<boolean>;
}

export const VaultLockOverlay: React.FC<VaultLockOverlayProps> = ({ open, onUnlock }) => {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const submit = async () => {
    if (!pin.trim() || busy) return;
    setBusy(true);
    const ok = await onUnlock(pin);
    setBusy(false);
    if (ok) setPin('');
  };

  return (
    <div className="lock-overlay">
      <div className="lock-card">
        <div className="brand-logo" style={{ width: 44, height: 44, fontSize: 17, margin: '0 auto 12px' }}>
          DA
        </div>
        <h3 style={{ margin: '0 0 6px' }}>🔒 私密梦境档案库已锁定</h3>
        <p style={{ margin: '0 0 16px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          请输入 Argon2id 应用锁 PIN 码以解锁本地 SQLite 档案
        </p>
        <input
          type="password"
          className="input"
          style={{ width: '100%', textAlign: 'center', fontSize: 16, letterSpacing: 4, marginBottom: 12 }}
          value={pin}
          autoFocus
          placeholder="••••"
          onChange={e => setPin(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') void submit();
          }}
        />
        <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => void submit()}>
          {busy ? '验证中...' : '解锁梦境档案库'}
        </button>
      </div>
    </div>
  );
};

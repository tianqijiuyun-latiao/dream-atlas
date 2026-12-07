import React, { useEffect, useState } from 'react';
import { bridge } from '../../services/bridge';
import { DesktopPrefsDto, LucidPrefsDto } from '../../types/domain';

export interface DesktopLucidTabProps {
  lucidPrefs: LucidPrefsDto;
  onSaveLucidPrefs: (prefs: LucidPrefsDto) => void;
  onDesktopPrefsSaved?: (prefs: DesktopPrefsDto) => void;
  onToast: (msg: string) => void;
}

const HOTKEY_PRESETS = ['Alt+Shift+D', 'Ctrl+Shift+D', 'Ctrl+Alt+D', 'Alt+Shift+N'];

/** Desktop tray, autostart, global zen hotkey, and Lucid Dream Reality Check preferences. */
export const DesktopLucidTab: React.FC<DesktopLucidTabProps> = ({
  lucidPrefs,
  onSaveLucidPrefs,
  onDesktopPrefsSaved,
  onToast
}) => {
  const [desktopPrefs, setDesktopPrefs] = useState<DesktopPrefsDto>({
    closeToTray: false,
    zenHotkey: 'Alt+Shift+D',
    autostart: false
  });
  const [desktopBusy, setDesktopBusy] = useState(false);

  useEffect(() => {
    void bridge.getDesktopPrefs().then(res => {
      if (res.ok && res.data) setDesktopPrefs(res.data);
    });
  }, []);

  const handleSaveDesktopPrefs = async () => {
    setDesktopBusy(true);
    const res = await bridge.saveDesktopPrefs(
      desktopPrefs.closeToTray,
      desktopPrefs.zenHotkey,
      desktopPrefs.autostart
    );
    setDesktopBusy(false);
    if (res.ok && res.data) {
      setDesktopPrefs(res.data);
      onDesktopPrefsSaved?.(res.data);
      onToast(
        `已应用桌面偏好：全局速记热键 ${res.data.zenHotkey}${res.data.closeToTray ? ' · 关闭最小化到托盘' : ''}${res.data.autostart ? ' · 开机自启' : ''}`
      );
    } else {
      onToast(res.error?.message ?? '保存桌面偏好失败');
    }
  };

  return (
    <>
      <div className="sec-card">
        <div className="sec-card-title">
          <span>🖥️ 常驻托盘与全局晨间速记热键</span>
        </div>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            marginBottom: 10,
            cursor: 'pointer'
          }}
        >
          <input
            type="checkbox"
            checked={desktopPrefs.closeToTray}
            onChange={e =>
              setDesktopPrefs(p => ({ ...p, closeToTray: e.target.checked }))
            }
          />
          <span>点击窗口关闭按钮时隐藏至系统托盘（右键托盘图标可彻底退出）</span>
        </label>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            marginBottom: 12,
            cursor: 'pointer'
          }}
        >
          <input
            type="checkbox"
            checked={desktopPrefs.autostart}
            onChange={e =>
              setDesktopPrefs(p => ({ ...p, autostart: e.target.checked }))
            }
          />
          <span>开机自动启动 Dream Atlas（写入 Windows 当前用户启动项，配合托盘实现全天候梦境捕捉）</span>
        </label>

        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
          全局一键唤醒「晨间 60s 暗光速记」快捷键（推荐预设或输入组合，如 <code>Alt+Shift+D</code>）：
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          {HOTKEY_PRESETS.map(hk => (
            <button
              key={hk}
              type="button"
              className={`btn btn-sm ${desktopPrefs.zenHotkey === hk ? 'btn-primary' : ''}`}
              onClick={() => setDesktopPrefs(p => ({ ...p, zenHotkey: hk }))}
            >
              {hk}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            className="input"
            style={{ maxWidth: 240, fontFamily: 'var(--font-mono)' }}
            value={desktopPrefs.zenHotkey}
            onChange={e =>
              setDesktopPrefs(p => ({ ...p, zenHotkey: e.target.value }))
            }
            placeholder="Alt+Shift+D"
          />
          <button
            className="btn btn-teal btn-sm"
            disabled={desktopBusy}
            onClick={() => void handleSaveDesktopPrefs()}
          >
            {desktopBusy ? '应用中…' : '保存并生效'}
          </button>
        </div>
      </div>

      <div className="sec-card">
        <div className="sec-card-title">
          <span>🌀 清醒梦 · 现实检验（Reality Check）定时提醒</span>
          <span className="mini-tag entity">
            {lucidPrefs.enabled ? '已开启' : '未开启'}
          </span>
        </div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
          在白天清醒时段每隔固定时间发送温和提醒，并附带你在「洞察 → 梦兆雷达」中钉选的个人梦兆，帮助建立条件反射。
        </div>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            marginBottom: 10,
            cursor: 'pointer'
          }}
        >
          <input
            type="checkbox"
            checked={lucidPrefs.enabled}
            onChange={e =>
              onSaveLucidPrefs({ ...lucidPrefs, enabled: e.target.checked })
            }
          />
          <span>启用日间温和现实检验提示（应用运行期间自动触发）</span>
        </label>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>间隔</span>
            <select
              className="input"
              style={{ width: 110 }}
              value={lucidPrefs.intervalMinutes}
              onChange={e =>
                onSaveLucidPrefs({
                  ...lucidPrefs,
                  intervalMinutes: Number(e.target.value) || 90
                })
              }
            >
              <option value={45}>45 分钟</option>
              <option value={60}>60 分钟</option>
              <option value={90}>90 分钟</option>
              <option value={120}>120 分钟</option>
              <option value={180}>180 分钟</option>
            </select>
          </label>

          <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>活跃时段</span>
            <input
              type="number"
              min={0}
              max={23}
              className="input"
              style={{ width: 64 }}
              value={lucidPrefs.startHour}
              onChange={e =>
                onSaveLucidPrefs({
                  ...lucidPrefs,
                  startHour: Math.max(0, Math.min(23, Number(e.target.value) || 9))
                })
              }
            />
            <span>:00 —</span>
            <input
              type="number"
              min={0}
              max={23}
              className="input"
              style={{ width: 64 }}
              value={lucidPrefs.endHour}
              onChange={e =>
                onSaveLucidPrefs({
                  ...lucidPrefs,
                  endHour: Math.max(0, Math.min(23, Number(e.target.value) || 22))
                })
              }
            />
            <span>:00</span>
          </label>
        </div>

        {lucidPrefs.pinnedSigns.length > 0 && (
          <div style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="muted" style={{ fontSize: 11.5 }}>已钉选梦兆锚点：</span>
            {lucidPrefs.pinnedSigns.map(sign => (
              <span key={sign} className="mini-tag entity">
                🌀 {sign}
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  );
};

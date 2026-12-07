import React, { useState } from 'react';
import { DesensitizeRuleDto, ThemeId } from '../../types/domain';

export interface AppearanceTabProps {
  theme: ThemeId;
  celebrationEnabled: boolean;
  rules: DesensitizeRuleDto[];
  onChangeTheme: (t: ThemeId) => void;
  onChangeCelebrationEnabled: (enabled: boolean) => void;
  onAddRule: (findText: string, replaceText: string) => void;
  onRemoveRule: (id: string) => void;
}

/** Appearance preferences (theme, streak celebration) and privacy desensitization rules editor. */
export const AppearanceTab: React.FC<AppearanceTabProps> = ({
  theme,
  celebrationEnabled,
  rules,
  onChangeTheme,
  onChangeCelebrationEnabled,
  onAddRule,
  onRemoveRule
}) => {
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');

  const handleAddRule = () => {
    const trimmedFind = findText.trim();
    const trimmedReplace = replaceText.trim();
    if (!trimmedFind || !trimmedReplace) return;
    onAddRule(trimmedFind, trimmedReplace);
    setFindText('');
    setReplaceText('');
  };

  return (
    <>
      <div className="sec-card">
        <div className="sec-card-title">
          <span>🎨 界面主题皮肤</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className={`btn ${theme === 'starlight' ? 'btn-primary' : ''}`}
            onClick={() => onChangeTheme('starlight')}
          >
            🌌 星夜天文台 (默认)
          </button>
          <button
            className={`btn ${theme === 'dreamcore' ? 'btn-primary' : ''}`}
            onClick={() => onChangeTheme('dreamcore')}
          >
            🔮 梦核暮紫
          </button>
          <button
            className={`btn ${theme === 'morning' ? 'btn-primary' : ''}`}
            onClick={() => onChangeTheme('morning')}
          >
            ☀️ 晨雾纸张 (浅色)
          </button>
        </div>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginTop: 10,
            fontSize: 12.5,
            cursor: 'pointer',
            color: 'var(--text-secondary)'
          }}
        >
          <input
            type="checkbox"
            checked={celebrationEnabled}
            onChange={e => onChangeCelebrationEnabled(e.target.checked)}
          />
          <span>🎉 开启星轨连续观测里程碑庆祝动效（关闭后仍保留徽章与连签统计）</span>
        </label>
      </div>

      <div className="sec-card">
        <div className="sec-card-title">
          <span>🛡️ 全局隐私脱敏词典（发布及导出海报时单遍无级联替换）</span>
        </div>
        {rules.map(r => (
          <div
            key={r.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 6,
              fontSize: 12.5
            }}
          >
            <span className="mini-tag">{r.findText}</span>
            <span>→</span>
            <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
              {r.replaceText}
            </span>
            <button className="btn btn-ghost btn-sm" onClick={() => onRemoveRule(r.id)}>
              删除
            </button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input
            type="text"
            className="input"
            placeholder="敏感词/真名，如：陈某"
            style={{ flex: 1 }}
            value={findText}
            onChange={e => setFindText(e.target.value)}
          />
          <input
            type="text"
            className="input"
            placeholder="替换为，如：[同事C]"
            style={{ flex: 1 }}
            value={replaceText}
            onChange={e => setReplaceText(e.target.value)}
          />
          <button className="btn btn-sm" onClick={handleAddRule}>
            添加规则
          </button>
        </div>
      </div>
    </>
  );
};

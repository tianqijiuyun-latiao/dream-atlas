import React, { useEffect, useMemo, useState } from 'react';
import { findDuplicateDream, suggestUniqueDreamTitle } from '../../core/dreamTitle';
import { getLocalIsoDate } from '../../core/streak';
import {
  DateType,
  DreamRecordDto,
  DreamStatus,
  DreamType,
  SENSORY_LIST,
  SensoryMap
} from '../../types/domain';

interface QuickDraftModalProps {
  open: boolean;
  presetDate?: string;
  forceFuzzy?: boolean;
  existingDreams?: DreamRecordDto[];
  onClose: () => void;
  onSave: (input: {
    title: string;
    content: string;
    dateType: DateType;
    dreamDate: string;
    fuzzyEra: string;
    dreamType: DreamType;
    lucidityScore: 1 | 2 | 3 | 4 | 5;
    sensory: SensoryMap;
    status: DreamStatus;
    openWorkbench: boolean;
  }) => void;
  onToast: (msg: string) => void;
}

export const QuickDraftModal: React.FC<QuickDraftModalProps> = ({
  open,
  presetDate,
  forceFuzzy = false,
  existingDreams = [],
  onClose,
  onSave,
  onToast
}) => {
  const todayIso = getLocalIsoDate();
  const [dateType, setDateType] = useState<DateType>('exact');
  const [dreamDate, setDreamDate] = useState(() => getLocalIsoDate());
  const [fuzzyEra, setFuzzyEra] = useState('');
  const [title, setTitle] = useState('');
  const [dreamType, setDreamType] = useState<DreamType>('vivid');
  const [lucidity, setLucidity] = useState<1 | 2 | 3 | 4 | 5>(3);
  const [sensory, setSensory] = useState<SensoryMap>({ tactile: 4 });
  const [content, setContent] = useState('');

  useEffect(() => {
    if (!open) return;
    const today = getLocalIsoDate();
    setDateType(forceFuzzy ? 'fuzzy' : 'exact');
    setDreamDate(presetDate && presetDate <= today ? presetDate : today);
    setFuzzyEra('');
    setTitle('');
    setDreamType('vivid');
    setLucidity(3);
    setSensory({ tactile: 4 });
    setContent('');
  }, [open, presetDate, forceFuzzy]);

  const duplicateDream = useMemo(
    () => findDuplicateDream(title, existingDreams),
    [title, existingDreams]
  );
  const suggestedTitle = useMemo(
    () => (duplicateDream ? suggestUniqueDreamTitle(title, existingDreams) : ''),
    [duplicateDream, title, existingDreams]
  );

  if (!open) return null;

  const submit = (status: DreamStatus, openWorkbench: boolean) => {
    if (dateType === 'exact' && dreamDate > todayIso) {
      onToast('该日期尚未到来，不能提前记录梦境');
      return;
    }
    if (duplicateDream) {
      onToast(`已存在同名梦境《${duplicateDream.title}》，请换个标题或点一键编号`);
      return;
    }
    if (!content.trim() && !title.trim() && !openWorkbench) {
      onToast('请至少写几句梦境内容或标题');
      return;
    }
    onSave({
      title: title.trim(),
      content: content.trim(),
      dateType,
      dreamDate,
      fuzzyEra: fuzzyEra.trim() || '时间不详',
      dreamType,
      lucidityScore: lucidity,
      sensory,
      status,
      openWorkbench
    });
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="modal-header">
          <div className="modal-title">✨ 极速记新梦（先捕获，晚点再整理）</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="meta-line">
            <span className="meta-label">时间类型</span>
            <div className="segmented">
              <button className={dateType === 'exact' ? 'active' : ''} onClick={() => setDateType('exact')}>
                精确日期
              </button>
              <button className={dateType === 'fuzzy' ? 'active' : ''} onClick={() => setDateType('fuzzy')}>
                模糊老梦 / 童年记忆
              </button>
            </div>
            {dateType === 'exact' ? (
              <input type="date" className="input" max={todayIso} value={dreamDate} onChange={e => setDreamDate(e.target.value)} />
            ) : (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="input" value="" onChange={e => e.target.value && setFuzzyEra(e.target.value)}>
                  <option value="">选择常用时期...</option>
                  <option value="童年时期 · 约2010年代初">童年时期</option>
                  <option value="中学时代 · 具体年份不详">中学时代</option>
                  <option value="几年前的某个夏天">几年前的夏天</option>
                  <option value="时间不详 · 反复出现">时间不详 · 反复出现</option>
                </select>
                <input
                  type="text"
                  className="input"
                  placeholder="或手填如：约2016年夏"
                  style={{ width: 170 }}
                  value={fuzzyEra}
                  onChange={e => setFuzzyEra(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="meta-line">
            <span className="meta-label">标题 (可选)</span>
            <input
              type="text"
              className="input"
              placeholder="不填则作为草稿自动截取首句展示..."
              style={{
                flex: 1,
                borderColor: duplicateDream ? 'var(--danger)' : undefined
              }}
              value={title}
              onChange={e => setTitle(e.target.value)}
            />
          </div>
          {duplicateDream && (
            <div className="wb-title-dup-banner" style={{ marginTop: -4, marginBottom: 4 }}>
              <span>
                ⚠ 已存在同名梦境《{duplicateDream.title}》（
                {duplicateDream.dreamDate || duplicateDream.fuzzyEra || '旧梦'}）
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setTitle(suggestedTitle)}
              >
                改为「{suggestedTitle}」
              </button>
            </div>
          )}

          <div className="meta-line">
            <span className="meta-label">性质与清醒</span>
            <select
              className="input"
              value={dreamType}
              onChange={e => setDreamType(e.target.value as DreamType)}
            >
              <option value="vivid">高拟真梦</option>
              <option value="lucid">清醒梦</option>
              <option value="recurring">连续梦</option>
              <option value="nightmare">噩梦</option>
              <option value="normal">普通梦</option>
            </select>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 6 }}>清醒度(自由意志):</span>
            <div style={{ display: 'inline-flex', gap: 5, cursor: 'pointer' }}>
              {([1, 2, 3, 4, 5] as const).map(lv => (
                <span
                  key={lv}
                  className={`l-dot ${lv <= lucidity ? 'on' : ''}`}
                  style={{ width: 12, height: 12 }}
                  onClick={() => setLucidity(lv)}
                />
              ))}
            </div>
          </div>

          <div className="meta-line">
            <span className="meta-label">感官体验</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {SENSORY_LIST.map(s => {
                const active = (sensory[s.key] ?? 0) > 0;
                return (
                  <span
                    key={s.key}
                    className={`chip ${active ? 'active' : ''}`}
                    onClick={() =>
                      setSensory(prev => {
                        const next = { ...prev };
                        if (next[s.key]) delete next[s.key];
                        else next[s.key] = 4;
                        return next;
                      })
                    }
                  >
                    {s.icon} {s.label}
                  </span>
                );
              })}
            </div>
          </div>

          <textarea
            className="wb-textarea"
            style={{ minHeight: 150 }}
            placeholder="刚醒来想到哪写到哪…… 支持使用 [[地点]] 或 @人物 直接建立双链"
            value={content}
            onChange={e => setContent(e.target.value)}
          />
        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost btn-sm" onClick={() => submit('draft', true)}>
            ↗ 切换到完整三栏工作台新建
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => submit('draft', false)}>
              存为待整理草稿
            </button>
            <button className="btn btn-primary" onClick={() => submit('organized', false)}>
              保存并整理
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

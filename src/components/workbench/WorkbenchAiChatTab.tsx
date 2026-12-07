import React from 'react';
import { AiMode, AiPerspective, DreamRecordDto } from '../../types/domain';
import { RichText } from '../RichText';

export interface WorkbenchAiChatTabProps {
  dream: DreamRecordDto;
  titleText: string;
  aiMode: AiMode;
  aiBusy: boolean;
  aiPerspective: AiPerspective;
  chatInput: string;
  onChangePerspective: (value: AiPerspective) => void;
  onChangeChatInput: (value: string) => void;
  onSendAiChat: (dreamId: string, perspective: AiPerspective, text: string) => void;
  onOpenSettings: () => void;
}

/**
 * Right-inspector multi-turn AI dream interpretation tab (`inspectorTab === 'ai'`).
 */
export const WorkbenchAiChatTab: React.FC<WorkbenchAiChatTabProps> = ({
  dream,
  titleText,
  aiMode,
  aiBusy,
  aiPerspective,
  chatInput,
  onChangePerspective,
  onChangeChatInput,
  onSendAiChat,
  onOpenSettings
}) => {
  if (aiMode === 'offline') {
    return (
      <div className="sec-card" style={{ textAlign: 'center', padding: '24px 14px' }}>
        <div style={{ fontSize: 26, marginBottom: 8 }}>🟢</div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>当前处于「本地离线模式」</div>
        <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 12px' }}>
          AI 增强层已拔除，所有记录、分幕、双链与图谱均纯本地运行。如需追问式解梦，可随时开启云端或本地 Ollama 模型。
        </p>
        <button className="btn btn-primary btn-sm" onClick={onOpenSettings}>
          去开启 AI 插件
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="sec-card">
        <div className="sec-card-title">
          <span>🧠 追问视角</span>
          <button className="btn btn-sm btn-ghost" onClick={onOpenSettings}>
            切换供应商 ⚙
          </button>
        </div>
        <div className="segmented" style={{ width: '100%' }}>
          <button
            style={{ flex: 1 }}
            className={aiPerspective === 'psychology' ? 'active' : ''}
            onClick={() => onChangePerspective('psychology')}
          >
            潜意识追问
          </button>
          <button
            style={{ flex: 1 }}
            className={aiPerspective === 'continuity' ? 'active' : ''}
            onClick={() => onChangePerspective('continuity')}
          >
            连续剧分析
          </button>
          <button
            style={{ flex: 1 }}
            className={aiPerspective === 'folklore' ? 'active' : ''}
            onClick={() => onChangePerspective('folklore')}
          >
            意象参考
          </button>
        </div>
      </div>
      <div style={{ flex: 1 }}>
        {(dream.aiChat.length > 0
          ? dream.aiChat
          : [
              {
                role: 'ai' as const,
                text: `已载入「${titleText}」。我是你的潜意识探索伴侣，不会生硬查词条算命。你可以先选一个视角，或告诉我哪个画面让你最在意？`,
                ts: ''
              }
            ]
        ).map((c, i) => (
          <div key={i} className={`chat-msg ${c.role}`}>
            <RichText text={c.text} />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          type="text"
          className="input"
          placeholder="回答 AI 的追问，或继续聊细节..."
          style={{ flex: 1, minWidth: 0 }}
          value={chatInput}
          disabled={aiBusy}
          onChange={e => onChangeChatInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && chatInput.trim() && !aiBusy) {
              onSendAiChat(dream.id, aiPerspective, chatInput.trim());
              onChangeChatInput('');
            }
          }}
        />
        <button
          className="btn btn-primary btn-sm"
          disabled={aiBusy}
          onClick={() => {
            if (!chatInput.trim() || aiBusy) return;
            onSendAiChat(dream.id, aiPerspective, chatInput.trim());
            onChangeChatInput('');
          }}
        >
          {aiBusy ? '思考中...' : '发送'}
        </button>
      </div>
    </>
  );
};

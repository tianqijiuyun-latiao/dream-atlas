import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Editor, EditorContent, Node, mergeAttributes, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Suggestion, { SuggestionProps } from '@tiptap/suggestion';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  DUAL_LINK_NODE_NAME,
  textToTipTapDoc,
  tipTapDocToText
} from '../core/editorSerializer';
import { SCENE_DIVIDER, countNovelStats, formatNovelText } from '../core/novelFormatter';
import { DreamRecordDto, EntityDto } from '../types/domain';

interface DreamEditorProps {
  value: string;
  placeholder?: string;
  entities: EntityDto[];
  allDreams: DreamRecordDto[];
  minHeight?: number;
  enableFocusMode?: boolean;
  onChange: (nextText: string) => void;
  onLinkSelected?: (name: string, kind: 'entity' | 'person') => void;
  onClickEntityName?: (name: string) => void;
  onToast?: (msg: string) => void;
}

interface SuggestionItem {
  id: string;
  label: string;
  kind: 'entity' | 'person';
  entityType: EntityDto['entityType'];
  count: number;
  isCreate?: boolean;
}

interface MenuState {
  open: boolean;
  kind: 'entity' | 'person';
  query: string;
  items: SuggestionItem[];
  selectedIndex: number;
  rect: { left: number; top: number };
  command: ((item: SuggestionItem) => void) | null;
}

interface EditorPrefs {
  indent: boolean;
  smartPunct: boolean;
  fontSize: 'sm' | 'md' | 'lg';
}

interface HoverEntityPreview {
  entity: EntityDto | null;
  label: string;
  kind: 'entity' | 'person';
  mentionCount: number;
  left: number;
  top: number;
}

const PREFS_STORAGE_KEY = 'dream_atlas_editor_prefs_v1';

const DEFAULT_PREFS: EditorPrefs = {
  indent: true,
  smartPunct: true,
  fontSize: 'md'
};

function loadEditorPrefs(): EditorPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<EditorPrefs>;
    return {
      indent: typeof parsed.indent === 'boolean' ? parsed.indent : true,
      smartPunct: typeof parsed.smartPunct === 'boolean' ? parsed.smartPunct : true,
      fontSize:
        parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg'
          ? parsed.fontSize
          : 'md'
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const OPEN_TO_CLOSE: Record<string, string> = {
  '“': '”',
  '「': '」',
  '（': '）',
  '《': '》'
};

const CLOSE_PAIRS = new Set<string>(Object.values(OPEN_TO_CLOSE));
const PAIRED_EMPTY = new Set<string>(['“”', '「」', '（）', '《》']);
const QUOTE_EXIT_CHARS = new Set<string>(['”', '」']);

const DualLinkNode = Node.create({
  name: DUAL_LINK_NODE_NAME,
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      kind: { default: 'entity' },
      label: { default: '' }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-dual-link]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const kind = HTMLAttributes.kind === 'person' ? 'person' : 'entity';
    const label = String(HTMLAttributes.label ?? '');
    const cls = kind === 'person' ? 'inline-person dual-chip' : 'inline-entity dual-chip';
    const display = kind === 'person' ? `@${label}` : `[[${label}]]`;
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-dual-link': kind,
        'data-dual-label': label,
        'data-dual-kind': kind,
        class: cls
      }),
      display
    ];
  }
});

const bracketPluginKey = new PluginKey('dualLinkBracketSuggestion');
const personPluginKey = new PluginKey('dualLinkPersonSuggestion');
const novelDecoPluginKey = new PluginKey('novelDecorations');

export const DreamEditor: React.FC<DreamEditorProps> = ({
  value,
  placeholder = '写下你的梦境…… 支持 [[实体]]、@人物、：自动带引号、Tab 缩进与 --- 场景分节',
  entities,
  allDreams,
  minHeight = 220,
  enableFocusMode = true,
  onChange,
  onLinkSelected,
  onClickEntityName,
  onToast
}) => {
  const [prefs, setPrefs] = useState<EditorPrefs>(loadEditorPrefs);
  const [focusMode, setFocusMode] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [hoverPreview, setHoverPreview] = useState<HoverEntityPreview | null>(null);
  const [menu, setMenu] = useState<MenuState>({
    open: false,
    kind: 'entity',
    query: '',
    items: [],
    selectedIndex: 0,
    rect: { left: 16, top: 48 },
    command: null
  });

  const entitiesRef = useRef(entities);
  const dreamsRef = useRef(allDreams);
  const onChangeRef = useRef(onChange);
  const onLinkSelectedRef = useRef(onLinkSelected);
  const onClickEntityNameRef = useRef(onClickEntityName);
  const lastSerializedRef = useRef<string>(value);
  const menuRef = useRef(menu);
  const prefsRef = useRef(prefs);
  const focusModeRef = useRef(focusMode);
  const findOpenRef = useRef(findOpen);
  const findQueryRef = useRef(findQuery);
  const editorRef = useRef<Editor | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const focusBodyRef = useRef<HTMLDivElement | null>(null);
  const initialCharsRef = useRef<number>(countNovelStats(value).chars);

  entitiesRef.current = entities;
  dreamsRef.current = allDreams;
  onChangeRef.current = onChange;
  onLinkSelectedRef.current = onLinkSelected;
  onClickEntityNameRef.current = onClickEntityName;
  menuRef.current = menu;
  prefsRef.current = prefs;
  focusModeRef.current = focusMode;
  findOpenRef.current = findOpen;
  findQueryRef.current = findQuery;

  const stats = useMemo(() => countNovelStats(value), [value]);
  const sessionDelta = Math.max(0, stats.chars - initialCharsRef.current);

  const matchCount = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!findOpen || !q) return 0;
    const plain = (value ?? '').replace(/\r\n/g, '\n').toLowerCase();
    let idx = 0;
    let count = 0;
    while (true) {
      const found = plain.indexOf(q, idx);
      if (found === -1) break;
      count += 1;
      idx = found + q.length;
    }
    return count;
  }, [value, findOpen, findQuery]);

  const updatePrefs = (updater: (prev: EditorPrefs) => EditorPrefs) => {
    setPrefs(prev => {
      const next = updater(prev);
      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const buildItems = (kind: 'entity' | 'person', query: string): SuggestionItem[] => {
    const q = query.trim().toLowerCase();
    const list: SuggestionItem[] = entitiesRef.current
      .filter(
        e =>
          (kind === 'entity' || e.entityType === 'person') &&
          (!q || e.name.toLowerCase().includes(q))
      )
      .slice(0, 6)
      .map(e => ({
        id: e.id,
        label: e.name,
        kind: e.entityType === 'person' ? 'person' : 'entity',
        entityType: e.entityType,
        count: dreamsRef.current.filter(d => d.confirmedEntityIds.includes(e.id)).length
      }));

    if (query.trim() && !list.some(i => i.label.toLowerCase() === q)) {
      list.push({
        id: '__create__',
        label: query.trim(),
        kind,
        entityType: kind === 'person' ? 'person' : 'location',
        count: 0,
        isCreate: true
      });
    }
    return list;
  };

  const makeSuggestionExtension = (
    name: string,
    pluginKey: PluginKey,
    char: string,
    kind: 'entity' | 'person'
  ) =>
    Node.create({
      name,
      addProseMirrorPlugins() {
        return [
          Suggestion<SuggestionItem>({
            editor: this.editor,
            pluginKey,
            char,
            allowSpaces: kind === 'entity',
            allow: ({ state, range }) => {
              if (char === '@') {
                const from = range.from;
                const textBefore = state.doc.textBetween(Math.max(0, from - 1), from, '\n', ' ');
                if (textBefore && !/[\s，。！？,.(（：“「\n]/.test(textBefore)) {
                  return false;
                }
              }
              return true;
            },
            items: ({ query }) => buildItems(kind, query),
            command: ({ editor, range, props: item }) => {
              editor
                .chain()
                .focus()
                .deleteRange(range)
                .insertContent([
                  {
                    type: DUAL_LINK_NODE_NAME,
                    attrs: {
                      kind: item.kind,
                      label: item.label
                    }
                  },
                  { type: 'text', text: ' ' }
                ])
                .run();
              onLinkSelectedRef.current?.(item.label, item.kind);
            },
            render: () => {
              const updateFromProps = (props: SuggestionProps<SuggestionItem>) => {
                const rect = props.clientRect?.();
                setMenu({
                  open: true,
                  kind,
                  query: props.query,
                  items: props.items,
                  selectedIndex: 0,
                  rect: rect
                    ? {
                        left: Math.min(window.innerWidth - 300, Math.max(12, rect.left)),
                        top: Math.min(window.innerHeight - 260, rect.bottom + 6)
                      }
                    : { left: 24, top: 64 },
                  command: item => props.command(item)
                });
              };

              return {
                onStart: props => updateFromProps(props),
                onUpdate: props => updateFromProps(props),
                onKeyDown: ({ event }) => {
                  const cur = menuRef.current;
                  if (!cur.open) return false;
                  if (event.key === 'Escape') {
                    setMenu(m => ({ ...m, open: false }));
                    return true;
                  }
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setMenu(m => ({
                      ...m,
                      selectedIndex: m.items.length ? (m.selectedIndex + 1) % m.items.length : 0
                    }));
                    return true;
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setMenu(m => ({
                      ...m,
                      selectedIndex: m.items.length
                        ? (m.selectedIndex - 1 + m.items.length) % m.items.length
                        : 0
                    }));
                    return true;
                  }
                  if (event.key === 'Enter' && cur.items.length > 0 && cur.command) {
                    event.preventDefault();
                    const picked = cur.items[cur.selectedIndex] ?? cur.items[0];
                    if (picked) cur.command(picked);
                    return true;
                  }
                  return false;
                },
                onExit: () => {
                  setMenu(m => ({ ...m, open: false, command: null }));
                }
              };
            }
          })
        ];
      }
    });

  const NovelDecorationExtension = useMemo(
    () =>
      Node.create({
        name: 'novelDecorations',
        addProseMirrorPlugins() {
          return [
            new Plugin({
              key: novelDecoPluginKey,
              props: {
                decorations(state) {
                  const decos: Decoration[] = [];
                  const { $head } = state.selection;
                  let activeParaPos: number | null = null;
                  for (let d = $head.depth; d > 0; d -= 1) {
                    if ($head.node(d).type.name === 'paragraph') {
                      activeParaPos = $head.before(d);
                      break;
                    }
                  }

                  const query = findOpenRef.current
                    ? findQueryRef.current.trim().toLowerCase()
                    : '';

                  state.doc.descendants((node, pos) => {
                    if (node.type.name === 'paragraph') {
                      const classes: string[] = [];
                      if (pos === activeParaPos) {
                        classes.push('is-active-para');
                      }
                      if (node.textContent.trim() === SCENE_DIVIDER) {
                        classes.push('novel-scene-divider');
                      }
                      if (classes.length > 0) {
                        decos.push(
                          Decoration.node(pos, pos + node.nodeSize, {
                            class: classes.join(' ')
                          })
                        );
                      }
                      return Boolean(query);
                    }
                    if (query && node.isText && node.text) {
                      const lower = node.text.toLowerCase();
                      let searchFrom = 0;
                      while (true) {
                        const hit = lower.indexOf(query, searchFrom);
                        if (hit === -1) break;
                        decos.push(
                          Decoration.inline(pos + hit, pos + hit + query.length, {
                            class: 'editor-find-match'
                          })
                        );
                        searchFrom = hit + query.length;
                      }
                    }
                    return false;
                  });

                  return DecorationSet.create(state.doc, decos);
                }
              }
            })
          ];
        }
      }),
    []
  );

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        horizontalRule: false
      }),
      Placeholder.configure({ placeholder }),
      DualLinkNode,
      NovelDecorationExtension,
      makeSuggestionExtension('dualLinkBracketTrigger', bracketPluginKey, '[[', 'entity'),
      makeSuggestionExtension('dualLinkPersonTrigger', personPluginKey, '@', 'person')
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [placeholder]
  );

  const editorClassName = useMemo(() => {
    const classes = ['tiptap-prose-area', `fs-${prefs.fontSize}`];
    if (prefs.indent) classes.push('novel-indent');
    return classes.join(' ');
  }, [prefs.fontSize, prefs.indent]);

  const editor: Editor | null = useEditor({
    extensions,
    content: textToTipTapDoc(value),
    editorProps: {
      attributes: {
        class: editorClassName,
        style: `min-height: ${minHeight}px;`
      },
      handleClick(_view, _pos, event) {
        const target = (event.target as HTMLElement | null)?.closest('[data-dual-label]');
        if (target && onClickEntityNameRef.current) {
          const label = target.getAttribute('data-dual-label');
          if (label) {
            setHoverPreview(null);
            onClickEntityNameRef.current(label);
            return true;
          }
        }
        return false;
      },
      handleTextInput(view, from, to, text) {
        if (view.composing || menuRef.current.open) return false;
        if (!prefsRef.current.smartPunct) return false;

        const { state } = view;
        const $from = state.selection.$from;
        const afterChar =
          to < state.doc.content.size &&
          state.selection.$to.parentOffset < state.selection.$to.parent.content.size
            ? state.doc.textBetween(to, to + 1, '', '')
            : '';

        // 1. 中文全角冒号 `：` 自动补全为 `：“|”`
        if (text === '：' && from === to) {
          if (afterChar !== '“' && afterChar !== '”') {
            const tr = state.tr.insertText('：“”', from, to);
            tr.setSelection(TextSelection.create(tr.doc, from + 2));
            view.dispatch(tr);
            return true;
          }
          return false;
        }

        // 2. 左引号 / 左括号 / 书名号：选中包裹 或 空选区成对插入
        const closeChar = OPEN_TO_CLOSE[text];
        if (closeChar) {
          if (from !== to) {
            const selected = state.doc.textBetween(from, to, '\n', '');
            const wrapped = `${text}${selected}${closeChar}`;
            const tr = state.tr.insertText(wrapped, from, to);
            tr.setSelection(TextSelection.create(tr.doc, from + wrapped.length));
            view.dispatch(tr);
            return true;
          }
          if (afterChar !== closeChar) {
            const tr = state.tr.insertText(`${text}${closeChar}`, from, to);
            tr.setSelection(TextSelection.create(tr.doc, from + 1));
            view.dispatch(tr);
            return true;
          }
          return false;
        }

        // 3. 右引号/右括号去重跳过
        if (CLOSE_PAIRS.has(text) && from === to && afterChar === text) {
          const tr = state.tr.setSelection(TextSelection.create(state.doc, from + 1));
          view.dispatch(tr);
          return true;
        }

        // 4. `...` -> `……` 与 `--` -> `——`
        if (from === to && $from.parentOffset >= 2 && text === '.') {
          const prev2 = $from.parent.textBetween(
            $from.parentOffset - 2,
            $from.parentOffset,
            '',
            ''
          );
          if (prev2 === '..') {
            const tr = state.tr.insertText('……', from - 2, from);
            view.dispatch(tr);
            return true;
          }
        }
        if (from === to && $from.parentOffset >= 1 && text === '-') {
          const prev1 = $from.parent.textBetween(
            $from.parentOffset - 1,
            $from.parentOffset,
            '',
            ''
          );
          const prev2 =
            $from.parentOffset >= 2
              ? $from.parent.textBetween($from.parentOffset - 2, $from.parentOffset - 1, '', '')
              : '';
          if (prev1 === '-' && prev2 !== '-') {
            const tr = state.tr.insertText('——', from - 1, from);
            view.dispatch(tr);
            return true;
          }
        }

        return false;
      },
      handleKeyDown(view, event) {
        if (view.composing || menuRef.current.open) return false;
        const { state } = view;
        const { from, to, $from } = state.selection;

        // Ctrl+F / Ctrl+H 打开编辑区查找替换
        if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 'f' || event.key.toLowerCase() === 'h')) {
          event.preventDefault();
          setFindOpen(true);
          window.setTimeout(() => findInputRef.current?.focus(), 30);
          return true;
        }

        // Escape 优先关闭查找栏或专注模式
        if (event.key === 'Escape') {
          if (findOpenRef.current) {
            event.preventDefault();
            setFindOpen(false);
            return true;
          }
          if (focusModeRef.current) {
            event.preventDefault();
            setFocusMode(false);
            return true;
          }
        }

        // Tab 插入两个中文全角大空格 `　　`，不跳走焦点
        if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
          event.preventDefault();
          const tr = state.tr.insertText('\u3000\u3000', from, to);
          view.dispatch(tr);
          return true;
        }

        // Backspace 在空引号/括号中间成对删除
        if (
          event.key === 'Backspace' &&
          prefsRef.current.smartPunct &&
          from === to &&
          $from.parentOffset > 0 &&
          $from.parentOffset < $from.parent.content.size
        ) {
          const before = $from.parent.textBetween(
            $from.parentOffset - 1,
            $from.parentOffset,
            '',
            ''
          );
          const after = $from.parent.textBetween(
            $from.parentOffset,
            $from.parentOffset + 1,
            '',
            ''
          );
          if (PAIRED_EMPTY.has(`${before}${after}`)) {
            event.preventDefault();
            const tr = state.tr.delete(from - 1, from + 1);
            view.dispatch(tr);
            return true;
          }
        }

        // Enter：1) ---/*** 转星辰分节符；2) 橙瓜标志性「引号内直接回车自动跳出换行」
        if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
          const paraText = $from.parent.textContent.trim();
          if (
            from === to &&
            $from.parent.type.name === 'paragraph' &&
            (paraText === '---' || paraText === '***' || paraText === '——-')
          ) {
            event.preventDefault();
            const paraStart = $from.start();
            const paraEnd = $from.end();
            let tr = state.tr.insertText(SCENE_DIVIDER, paraStart, paraEnd);
            const splitPos = paraStart + SCENE_DIVIDER.length;
            tr = tr.split(splitPos);
            tr = tr.setSelection(TextSelection.near(tr.doc.resolve(splitPos + 2)));
            view.dispatch(tr.scrollIntoView());
            return true;
          }

          if (
            prefsRef.current.smartPunct &&
            from === to &&
            $from.parentOffset > 0 &&
            $from.parentOffset < $from.parent.content.size
          ) {
            const after = $from.parent.textBetween(
              $from.parentOffset,
              $from.parentOffset + 1,
              '',
              ''
            );
            if (QUOTE_EXIT_CHARS.has(after)) {
              event.preventDefault();
              let tr = state.tr.split(from + 1);
              tr = tr.setSelection(TextSelection.near(tr.doc.resolve(from + 2)));
              view.dispatch(tr.scrollIntoView());
              return true;
            }
          }
        }

        return false;
      },
      handleDOMEvents: {
        // 兼容 Windows 中文输入法（微软拼音/搜狗）通过 compositionend 提交 `：` / `“”` / `...`
        compositionend(view, event) {
          if (!prefsRef.current.smartPunct) return false;
          const data = (event as CompositionEvent).data ?? '';
          if (!data) return false;
          window.requestAnimationFrame(() => {
            if (view.isDestroyed || menuRef.current.open) return;
            const { state } = view;
            const { from, to, $from } = state.selection;
            if (from !== to || $from.parentOffset === 0) return;

            const before1 = $from.parent.textBetween(
              $from.parentOffset - 1,
              $from.parentOffset,
              '',
              ''
            );
            const after1 =
              $from.parentOffset < $from.parent.content.size
                ? $from.parent.textBetween($from.parentOffset, $from.parentOffset + 1, '', '')
                : '';

            if (data.endsWith('：') && before1 === '：' && after1 !== '“' && after1 !== '”') {
              const tr = state.tr.insertText('“”', from, from);
              tr.setSelection(TextSelection.create(tr.doc, from + 1));
              view.dispatch(tr);
              return;
            }

            if (data.length === 1 && OPEN_TO_CLOSE[data] && before1 === data) {
              const closeChar = OPEN_TO_CLOSE[data];
              if (after1 !== closeChar) {
                const tr = state.tr.insertText(closeChar, from, from);
                tr.setSelection(TextSelection.create(tr.doc, from));
                view.dispatch(tr);
              }
            }
          });
          return false;
        }
      }
    },
    onUpdate({ editor: ed }) {
      const nextText = tipTapDocToText(ed.getJSON());
      lastSerializedRef.current = nextText;
      onChangeRef.current(nextText);
    },
    onSelectionUpdate({ editor: ed }) {
      if (!focusModeRef.current || !focusBodyRef.current) return;
      window.requestAnimationFrame(() => {
        if (!focusBodyRef.current || ed.isDestroyed) return;
        try {
          const coords = ed.view.coordsAtPos(ed.state.selection.head);
          const container = focusBodyRef.current;
          const box = container.getBoundingClientRect();
          if (coords.bottom > box.bottom - box.height * 0.25 || coords.top < box.top + box.height * 0.16) {
            const targetTop = container.scrollTop + (coords.top - box.top) - box.height * 0.42;
            container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
          }
        } catch {
          // ignore invalid pos
        }
      });
    }
  });

  editorRef.current = editor;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setOptions({
      editorProps: {
        attributes: {
          class: editorClassName,
          style: `min-height: ${focusMode ? Math.max(minHeight, 480) : minHeight}px;`
        }
      }
    });
  }, [editor, editorClassName, minHeight, focusMode]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(novelDecoPluginKey, true));
  }, [editor, findOpen, findQuery]);

  useEffect(() => {
    if (!editor) return;
    if (value !== lastSerializedRef.current) {
      lastSerializedRef.current = value;
      editor.commands.setContent(textToTipTapDoc(value), false);
    }
  }, [value, editor]);

  const handleInsertDivider = () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    let tr = editor.state.tr.insertText(`\n${SCENE_DIVIDER}\n`, from, to);
    const nextPos = Math.min(tr.doc.content.size, from + SCENE_DIVIDER.length + 2);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos)));
    editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
  };

  const handleFormatNovel = () => {
    if (!editor) return;
    const current = tipTapDocToText(editor.getJSON());
    const formatted = formatNovelText(current);
    if (formatted === current) {
      onToast?.('段落与标点已很整洁，无需调整');
      return;
    }
    const nextDoc = editor.schema.nodeFromJSON(textToTipTapDoc(formatted));
    const tr = editor.state.tr.replaceWith(0, editor.state.doc.content.size, nextDoc.content);
    editor.view.dispatch(tr);
    editor.commands.focus();
    onToast?.('已完成小说式一键排版（按 Ctrl+Z 可撤回）');
  };

  const handleReplaceNext = () => {
    if (!editor) return;
    const q = findQuery.trim();
    if (!q) return;
    const qLower = q.toLowerCase();
    const doc = editor.state.doc;
    const cursorPos = editor.state.selection.to;
    const matches: Array<{ from: number; to: number }> = [];

    doc.descendants((node, pos) => {
      if (node.isText && node.text) {
        const lower = node.text.toLowerCase();
        let idx = 0;
        while (true) {
          const hit = lower.indexOf(qLower, idx);
          if (hit === -1) break;
          matches.push({ from: pos + hit, to: pos + hit + q.length });
          idx = hit + q.length;
        }
      }
      return true;
    });

    if (matches.length === 0) {
      onToast?.('未找到匹配内容');
      return;
    }
    const picked = matches.find(m => m.from >= cursorPos) ?? matches[0];
    let tr = editor.state.tr.insertText(replaceQuery, picked.from, picked.to);
    const nextCursor = picked.from + replaceQuery.length;
    tr = tr.setSelection(TextSelection.create(tr.doc, nextCursor));
    editor.view.dispatch(tr.scrollIntoView());
  };

  const handleReplaceAll = () => {
    if (!editor) return;
    const q = findQuery.trim();
    if (!q) return;
    const qLower = q.toLowerCase();
    const matches: Array<{ from: number; to: number }> = [];

    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text) {
        const lower = node.text.toLowerCase();
        let idx = 0;
        while (true) {
          const hit = lower.indexOf(qLower, idx);
          if (hit === -1) break;
          matches.push({ from: pos + hit, to: pos + hit + q.length });
          idx = hit + q.length;
        }
      }
      return true;
    });

    if (matches.length === 0) {
      onToast?.('未找到可替换的内容');
      return;
    }

    let tr = editor.state.tr;
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const m = matches[i];
      tr = tr.insertText(replaceQuery, m.from, m.to);
    }
    editor.view.dispatch(tr);
    onToast?.(`已批量替换 ${matches.length} 处（按 Ctrl+Z 可撤回）`);
  };

  const handleShellMouseOver = (e: React.MouseEvent<HTMLDivElement>) => {
    const chip = (e.target as HTMLElement | null)?.closest('[data-dual-label]') as HTMLElement | null;
    if (!chip) {
      if (hoverPreview) setHoverPreview(null);
      return;
    }
    const label = chip.getAttribute('data-dual-label') ?? '';
    const kind = chip.getAttribute('data-dual-kind') === 'person' ? 'person' : 'entity';
    if (!label) return;
    const entity =
      entitiesRef.current.find(ent => ent.name.toLowerCase() === label.toLowerCase()) ?? null;
    const mentionCount = entity
      ? dreamsRef.current.filter(d => d.confirmedEntityIds.includes(entity.id)).length
      : 0;
    const rect = chip.getBoundingClientRect();
    setHoverPreview({
      entity,
      label,
      kind,
      mentionCount,
      left: Math.min(window.innerWidth - 270, Math.max(12, rect.left)),
      top: Math.max(12, rect.bottom + 8)
    });
  };

  const cycleFontSize = () => {
    updatePrefs(prev => ({
      ...prev,
      fontSize: prev.fontSize === 'sm' ? 'md' : prev.fontSize === 'md' ? 'lg' : 'sm'
    }));
  };

  const fontLabel = prefs.fontSize === 'sm' ? '字号:小' : prefs.fontSize === 'lg' ? '字号:大' : '字号:中';

  const shellContent = (
    <div
      className={`tiptap-shell ${focusMode ? 'is-focus-mode' : ''}`}
      onMouseOver={handleShellMouseOver}
      onMouseLeave={() => setHoverPreview(null)}
    >
      <div className="tiptap-toolbar">
        <div className="tiptap-toolbar-hint">
          <span>
            <code>[[</code> 关联实体 · <code>@</code> 关联人物 · 点胶囊查图谱
          </span>
        </div>
        <div className="tiptap-toolbar-actions">
          <button
            type="button"
            className={`tiptap-tool-btn ${prefs.indent ? 'active' : ''}`}
            title="开启/关闭中文小说首行缩进两格"
            onClick={() => updatePrefs(p => ({ ...p, indent: !p.indent }))}
          >
            ¶ 首行缩进
          </button>
          <button
            type="button"
            className={`tiptap-tool-btn ${prefs.smartPunct ? 'active' : ''}`}
            title="开启/关闭 ：自动带“”、成对引号与回车跳出引号"
            onClick={() => updatePrefs(p => ({ ...p, smartPunct: !p.smartPunct }))}
          >
            “” 智能标点
          </button>
          <button
            type="button"
            className="tiptap-tool-btn"
            title="插入星辰分节符（也可以另起一行打 --- 回车）"
            onClick={handleInsertDivider}
          >
            ✦ 分节
          </button>
          <button
            type="button"
            className="tiptap-tool-btn"
            title="清理多余空格/空行并规范中英文标点（保留双链，支持 Ctrl+Z 撤回）"
            onClick={handleFormatNovel}
          >
            ✨ 一键排版
          </button>
          <button
            type="button"
            className={`tiptap-tool-btn ${findOpen ? 'active' : ''}`}
            title="正文中查找与批量替换 (Ctrl+F)"
            onClick={() => {
              setFindOpen(v => {
                const next = !v;
                if (next) {
                  window.setTimeout(() => findInputRef.current?.focus(), 30);
                }
                return next;
              });
            }}
          >
            🔍 查找
          </button>
          <button
            type="button"
            className="tiptap-tool-btn"
            title="切换正文阅读字号（小 / 中 / 大）"
            onClick={cycleFontSize}
          >
            {fontLabel}
          </button>
          {enableFocusMode && (
            <button
              type="button"
              className={`tiptap-tool-btn ${focusMode ? 'active' : ''}`}
              title={focusMode ? '退出专注稿纸模式 (Esc)' : '进入小说专注稿纸模式（居中打字机视角）'}
              onClick={() => setFocusMode(v => !v)}
            >
              {focusMode ? '✕ 退出专注' : '⛶ 专注'}
            </button>
          )}
        </div>
      </div>

      {findOpen && (
        <div className="editor-find-bar">
          <input
            ref={findInputRef}
            type="text"
            className="input"
            placeholder="查找文本..."
            style={{ width: 150, padding: '4px 8px', fontSize: 12 }}
            value={findQuery}
            onChange={e => setFindQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                setFindOpen(false);
                editor?.commands.focus();
              } else if (e.key === 'Enter') {
                e.preventDefault();
                handleReplaceNext();
              }
            }}
          />
          <span className="muted" style={{ fontSize: 11.5, minWidth: 56 }}>
            {findQuery.trim() ? `${matchCount} 处匹配` : '输入关键词'}
          </span>
          <input
            type="text"
            className="input"
            placeholder="替换为..."
            style={{ width: 140, padding: '4px 8px', fontSize: 12 }}
            value={replaceQuery}
            onChange={e => setReplaceQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                setFindOpen(false);
                editor?.commands.focus();
              }
            }}
          />
          <button type="button" className="btn btn-sm" onClick={handleReplaceNext}>
            替换下一处
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={handleReplaceAll}>
            全部替换
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setFindOpen(false);
              editor?.commands.focus();
            }}
          >
            ✕
          </button>
        </div>
      )}

      <div ref={focusBodyRef} className={focusMode ? 'editor-focus-scroll' : undefined}>
        <EditorContent editor={editor} />
      </div>

      <div className="tiptap-status-bar">
        <span className="tiptap-status-tips">
          Tab 空两格 · ：自动带“” · ”前直接回车跳出 · ... 转…… · -- 转——
        </span>
        <span className="tiptap-status-counts">
          共 <b>{stats.chars}</b> 字 · {stats.paragraphs} 段
          {stats.readMins > 0 ? ` · 约 ${stats.readMins} 分钟` : ''}
          {sessionDelta > 0 && (
            <span className="tiptap-session-delta"> · 本次 +{sessionDelta} 字</span>
          )}
        </span>
      </div>

      {hoverPreview && (
        <div
          className="entity-hover-card"
          style={{ left: hoverPreview.left, top: hoverPreview.top }}
        >
          <div className="entity-hover-head">
            <span>
              {hoverPreview.kind === 'person' ? '@' : '📍'} <b>{hoverPreview.label}</b>
            </span>
            <span className="mini-tag">
              {hoverPreview.entity
                ? `出现 ${hoverPreview.mentionCount} 场梦`
                : '待收录新实体'}
            </span>
          </div>
          <div className="entity-hover-desc">
            {hoverPreview.entity?.description?.trim()
              ? hoverPreview.entity.description
              : '暂无详细设定描述，点击该双链胶囊可前往图谱补充或查看关联。'}
          </div>
        </div>
      )}

      {menu.open && (
        <div
          className="ac-popover fixed-ac"
          style={{ left: menu.rect.left, top: menu.rect.top }}
        >
          <div className="ac-header">
            {menu.kind === 'person' ? '👤 联想梦境人物 (@)' : '📍 联想地点或意象 ([[...]])'}
          </div>
          {menu.items.length === 0 ? (
            <div className="ac-item" style={{ color: 'var(--text-muted)' }}>
              输入关键词以匹配或创建双链...
            </div>
          ) : (
            menu.items.map((item, idx) => (
              <div
                key={`${item.id}_${idx}`}
                className={`ac-item ${idx === menu.selectedIndex ? 'active' : ''}`}
                style={
                  item.isCreate
                    ? { borderTop: '1px solid var(--border-subtle)', color: 'var(--accent-teal)' }
                    : undefined
                }
                onMouseDown={ev => {
                  ev.preventDefault();
                  menu.command?.(item);
                }}
              >
                <span>
                  {item.isCreate
                    ? `+ 新建并双链「${item.label}」`
                    : `${item.kind === 'person' ? '@' : '📍'} ${item.label}`}
                </span>
                {!item.isCreate && <span className="mini-tag">{item.count}次</span>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );

  if (focusMode) {
    return (
      <div
        className="editor-focus-overlay"
        onMouseDown={e => {
          if (e.target === e.currentTarget) setFocusMode(false);
        }}
      >
        <div className="editor-focus-paper">{shellContent}</div>
      </div>
    );
  }

  return shellContent;
};

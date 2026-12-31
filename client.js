window.__ModuleLoader__.load({
  id: 'dsh-oneboard',
  factory(require) {
    const {
      createElement,
      useEffect,
      useRef,
      useState,
      useSyncExternalStore,
    } = require('react');
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');
    return {
      inject: [
        'slots',
        'sidebarRightTabs',
        'sidebarRight',
        'sessions',
        'conversation',
      ],
      apply(ctx) {
        const title = 'OneBoard';
        const id = 'dsh-oneboard';
        const paths = window.__DSH_HOST_PATHS__;
        function addToChat(sessionId, inputActions, sources) {
          const binding = ctx.sessions.binding(sessionId);
          const input = ctx.conversation.input.for(binding.ctx);
          const files = [];
          const mentions = [];
          const links = [];
          for (const source of sources) {
            if (source.kind === 'site') {
              links.push(source.path);
              continue;
            }
            if (
              source.image &&
              source.file instanceof Blob &&
              ctx.conversation.createDrafts
            ) {
              files.push(
                new File([source.file], source.name, {
                  type: source.file.type,
                }),
              );
              continue;
            }
            const folder = source.kind === 'folder';
            const path = folder
              ? source.path.replace(/[/\\]+$/, '') + '/'
              : source.path;
            if (/[\r\n"]/.test(path)) throw new Error('Invalid reference');
            const ref = /\s/.test(path) ? '@"' + path + '"' : '@' + path;
            mentions.push({
              source: 'reference',
              ref,
              clipboardText: ref,
              label: source.name + (folder ? '/' : ''),
              appearance: folder ? 'folder' : 'file',
            });
          }
          if (
            ctx.sessions.binding(sessionId) !== binding ||
            ctx.sidebarRight.mounted.getSnapshot() !== sessionId ||
            !input.canInsertReferences()
          )
            throw new Error('Draft unavailable');
          if (links.length && !inputActions)
            throw new Error('Draft unavailable');
          const drafts = files.length
            ? ctx.conversation.createDrafts(
                sessionId,
                files,
                binding.session.getSnapshot().subagent === null,
              )
            : [];
          try {
            if (mentions.length && !input.addReferences(mentions))
              throw new Error('Draft unavailable');
            if (links.length) {
              const span = inputActions.captureInsertion();
              if (
                !inputActions.insertText(' ' + links.join(' ') + ' ', {
                  ...span,
                  start: span.end,
                })
              )
                throw new Error('Draft unavailable');
            }
            if (
              drafts.length &&
              !input.addAttachments(drafts.map((draft) => draft.id))
            )
              throw new Error('Draft unavailable');
          } catch (error) {
            if (drafts.length) ctx.conversation.releaseDraftAttachments(drafts);
            throw error;
          }
          input.focus();
        }

        // The title and body share a signal for the lifetime of one tab.
        const titles = new WeakMap();
        function useOneBoardTitle(useTabInfo) {
          const { tab } = useTabInfo();
          if (!titles.has(tab.signal))
            titles.set(tab.signal, createSnapshotStore(title));
          return titles.get(tab.signal);
        }
        function OneBoardTabTitle({ useTabInfo }) {
          const store = useOneBoardTitle(useTabInfo);
          const label = useSyncExternalStore(
            store.subscribe,
            store.getSnapshot,
          );
          return createElement(
            'span',
            {
              title: label,
              style: {
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            label,
          );
        }
        function OneBoardTab({
          sessionId,
          inputActions,
          useWorkspaces,
          useTabInfo,
        }) {
          const tabTitle = useOneBoardTitle(useTabInfo);
          const frame = useRef(null);
          const workspace = useWorkspaces(
            (state) =>
              state.items.find((item) => item.sessionIds.includes(sessionId))
                ?.workspaceId,
          );
          const [view, setView] = useState(null);
          const [attempt, retry] = useState(0);
          const url =
            view?.session === sessionId && view.workspace === workspace
              ? view.url
              : undefined;
          useEffect(() => {
            const controller = new AbortController();
            async function open() {
              const response = await fetch(
                '/oneboard/view?session=' + encodeURIComponent(sessionId),
                {
                  method: 'POST',
                  headers: { 'x-oneboard-view': '1' },
                  signal: controller.signal,
                },
              );
              if (!response.ok) throw new Error('OneBoard unavailable');
              const { url } = await response.json();
              if (!controller.signal.aborted)
                setView({ session: sessionId, workspace, url });
            }
            void open().catch((error) => {
              if (controller.signal.aborted) return;
              console.error(error);
              setView({ session: sessionId, workspace, url: null });
            });
            return () => controller.abort();
          }, [sessionId, workspace, attempt]);
          useEffect(() => {
            if (!url) return;
            const origin = new URL(url).origin;
            const resolve = (event) => {
              if (
                event.source !== frame.current?.contentWindow ||
                event.origin !== origin ||
                !event.data?.type
              )
                return;
              if (event.data.type === 'board:title') {
                if (typeof event.data.title === 'string')
                  tabTitle.set(event.data.title);
                return;
              }
              const port = event.ports[0];
              if (!port) return;
              try {
                switch (event.data.type) {
                  case 'board:paths':
                    port.postMessage(
                      event.data.files.map(
                        (file) => paths?.pathFor(file) ?? '',
                      ),
                    );
                    break;
                  case 'board:chat':
                    addToChat(sessionId, inputActions, event.data.sources);
                    port.postMessage(true);
                    break;
                }
              } catch (error) {
                console.error(error);
                port.postMessage(false);
              } finally {
                port.close();
              }
            };
            window.addEventListener('message', resolve);
            return () => window.removeEventListener('message', resolve);
          }, [sessionId, inputActions, tabTitle, url]);
          if (url === null)
            return createElement(
              'button',
              { onClick: () => retry(attempt + 1) },
              title,
            );
          if (!url) return null;
          return createElement('iframe', {
            key: workspace ?? sessionId,
            ref: frame,
            title,
            src: url + (paths ? '#desktop' : '#' + window.location.origin),
            allow: 'clipboard-write',
            style: {
              display: 'block',
              width: '100%',
              height: '100%',
              border: 0,
            },
          });
        }
        ctx.effect(() =>
          ctx.sidebarRightTabs.register({
            id,
            kind: 'oneboard',
            title: () => title,
            guide: [{ id: 'oneboard', order: 40, title: () => title }],
            keepMounted: true,
          }),
        );
        ctx.effect(() =>
          ctx.slots.inject('sidebar.right.pane.tab', () =>
            ctx.slots.register(
              { name: 'sidebar.right.pane.tab', key: id },
              OneBoardTab,
            ),
          ),
        );
        ctx.effect(() =>
          ctx.slots.inject('sidebar.right.pane.tab.title', () =>
            ctx.slots.register(
              { name: 'sidebar.right.pane.tab.title', key: id },
              OneBoardTabTitle,
            ),
          ),
        );
      },
    };
  },
});

import { spawn } from 'node:child_process';
import { dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

export const inject = ['webServer', 'sessions', 'workspaceRegistry', 'tools'];

// The DSH process serves several workspaces. Each short-lived MCP connection
// inherits only the calling workspace's directory. OneBoard owns the resident app.
async function call(config, cwd, method, params, signal) {
  const child = spawn(config.command, config.args, {
    cwd,
    timeout: 30000,
    signal,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  const reader = lines[Symbol.asyncIterator]();
  const failed = (error) => child.stdout.destroy(error);
  child.on('error', failed);
  child.stdin.on('error', failed);
  function send(message) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }
  async function request(id, method, params) {
    send({ id, method, params });
    for (;;) {
      const { value, done } = await reader.next();
      if (done) throw new Error('OneBoard closed the MCP connection');
      const reply = JSON.parse(value);
      if (reply.id === undefined) continue;
      if (reply.jsonrpc !== '2.0' || reply.id !== id)
        throw new Error('Invalid OneBoard MCP reply');
      if (reply.error) throw new Error(reply.error.message);
      return reply.result;
    }
  }
  try {
    await request(1, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'dsh-oneboard', version: '1' },
    });
    send({ method: 'notifications/initialized' });
    const result = await request(2, method, params);
    if (result.isError) throw new Error(result.content[0].text);
    return result;
  } finally {
    child.stdin.end();
    lines.close();
  }
}

export async function apply(ctx) {
  const config = {
    command: join(
      process.env.LOCALAPPDATA,
      'Programs',
      'OneBoard',
      'OneBoard.exe',
    ),
    args: ['--mcp', '--host', 'dsh'],
  };
  const server = ctx.webServer;
  if (server.host !== '127.0.0.1' || server.protocol !== 'http:')
    throw new Error('OneBoard requires a local DSH host.');
  const registry = ctx.workspaceRegistry;
  async function projectCall(sessionId, name, args = {}, signal) {
    const workspace = registry.resolveBySession(sessionId);
    if (!workspace) throw new Error('Missing session workspace');
    const cwd = registry.environments.mainDirectory(
      workspace.defaultEnvironmentId,
    );
    if (!cwd || !isAbsolute(cwd))
      throw new Error('Missing workspace directory');
    if (name === 'collect') args = { ...args, projectRoot: cwd };
    if (name !== 'board_status') args = { ...args, workspaceId: workspace.id };
    const result = await call(
      config,
      cwd,
      'tools/call',
      { name, arguments: args },
      signal,
    );
    return result.structuredContent;
  }

  // Discovery is local to the MCP relay and opens no project.
  const { tools } = await call(
    config,
    dirname(config.command),
    'tools/list',
    {},
  );
  for (const tool of tools) {
    if (tool.name === 'collect') continue;
    ctx.tools.register({
      name: 'mcp__oneboard__' + tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
      output: {
        schema: tool.outputSchema ?? { type: 'object' },
        render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }],
      },
      execute(args, execution) {
        return projectCall(
          execution.agent?.session.id,
          tool.name,
          args,
          execution.signal,
        );
      },
    });
  }

  // Only live deliveries count. A transcript replay must not re-import files.
  const delivered = new WeakMap();
  ctx.on('session/event', (session, event) => {
    if (
      event.type !== 'deliverables/presented' ||
      event.seq <= delivered.get(session)
    )
      return;
    delivered.set(session, event.seq);
    const paths = event.data.files.map((file) => file.path);
    if (paths.length)
      void projectCall(session.id, 'collect', {
        turnId: session.id + '/' + event.seq,
        paths,
      }).catch(console.error);
  });
  ctx.effect(() =>
    server.register({
      kind: 'exact',
      path: '/oneboard/view',
      auth: 'required',
      async handler(req, res, peer) {
        if (
          peer?.principal.kind !== 'owner' ||
          req.method !== 'POST' ||
          req.headers['x-oneboard-view'] !== '1'
        )
          return res.writeHead(403).end();
        try {
          const session = new URL(req.url, server.getOrigin()).searchParams.get(
            'session',
          );
          const { url } = await projectCall(session, 'open_board');
          const view = new URL(url);
          if (view.protocol !== 'http:' || view.hostname !== '127.0.0.1')
            throw new Error('Expected a local OneBoard view');
          res
            .writeHead(200, {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
            })
            .end(JSON.stringify({ url }));
        } catch (error) {
          console.error(error);
          res.writeHead(502).end();
        }
      },
    }),
  );
}

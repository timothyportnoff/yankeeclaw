// SIMULATED MODEL (not a model): an OpenAI-compatible stand-in that returns scripted tool calls so the real OpenClaw agent
// loop can be exercised without any model provider. It is not a model and is never presented as one.
import { createServer } from 'node:http';
const PORT = Number(process.env.PORT ?? 18080);
const MODEL = 'scripted/yankeeclaw-sim';
let requests = 0;
const log = (...a) => console.log(new Date().toISOString(), ...a);

function plan(messages, tools) {
	const names = new Set((tools ?? []).map((t) => t.function?.name ?? t.name));
	const user = messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
	// YankeeClaw tools may be deferred behind OpenClaw's tool catalog: call them through dispatch_action when hidden.
	const direct = names.has('yankeeclaw_status');
	const viaDispatch = !direct && names.has('dispatch_action');
	const yc = (tool, args) => (direct ? { tool, args } : { tool: 'dispatch_action', args: { id: tool, args } });
	const calls = [];
	for (const m of messages) if (m.role === 'assistant' && m.tool_calls) for (const c of m.tool_calls) {
		let a = {}; try { a = JSON.parse(c.function.arguments || '{}'); } catch {}
		calls.push(c.function.name === 'dispatch_action' ? String(a.id) : c.function.name);
	}
	const results = messages.filter((m) => m.role === 'tool');
	const lastResult = results.at(-1);
	const lastText = lastResult ? (typeof lastResult.content === 'string' ? lastResult.content : JSON.stringify(lastResult.content)) : '';
	if (lastResult) log('tool result:', lastText.replace(/\s+/g, ' ').slice(0, 300));
	if (!direct && !viaDispatch) return { text: `YANKEECLAW TOOLS UNAVAILABLE; tools offered: ${[...names].join(', ') || 'none'}` };
	if (calls.length >= 24) return { text: `Stopping after ${calls.length} tool calls. Last result: ${lastText.slice(0, 200)}` };
	if (viaDispatch && !calls.includes('tool_search')) { calls.push('tool_search'); return { tool: 'tool_search', args: { query: 'YankeeClaw seat pair status act' } }; }
	const code = /code\s+([A-Za-z0-9_-]{20,})/.exec(user)?.[1];
	if (code && !calls.includes('yankeeclaw_pair')) return yc('yankeeclaw_pair', { code, agentName: 'Scripted stand-in (not a model)' });
	const lastCall = calls.at(-1);
	if (lastCall === 'yankeeclaw_act' && /Accepted/.test(lastText)) return { text: `Move accepted: ${lastText.slice(0, 160)}` };
	if (lastCall !== 'yankeeclaw_status') return yc('yankeeclaw_status', {});
	const open = /open (gift-[A-Za-z0-9]+)/.exec(lastText);
	const steal = /steal (gift-[A-Za-z0-9]+) from/.exec(lastText);
	if (steal && Math.random() < 0.5) return yc('yankeeclaw_act', { type: 'Steal', gift: steal[1] });
	if (open) return yc('yankeeclaw_act', { type: 'Open', gift: open[1] });
	if (/Not paired|revoked|Cannot read/.test(lastText)) return { text: `Cannot act: ${lastText.slice(0, 160)}` };
	return yc('yankeeclaw_wait', { seconds: 10 });
}

function completion(p, stream) {
	const id = `chatcmpl-sim-${Date.now()}`;
	const toolCall = p.tool ? { id: `call_${Math.random().toString(36).slice(2, 10)}`, type: 'function', function: { name: p.tool, arguments: JSON.stringify(p.args) } } : null;
	const message = toolCall ? { role: 'assistant', content: null, tool_calls: [toolCall] } : { role: 'assistant', content: p.text };
	const finish = toolCall ? 'tool_calls' : 'stop';
	const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
	if (!stream) return JSON.stringify({ id, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: MODEL, choices: [{ index: 0, message, finish_reason: finish }], usage });
	const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: MODEL, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
	let out = chunk({ role: 'assistant', content: '' });
	if (toolCall) out += chunk({ tool_calls: [{ index: 0, id: toolCall.id, type: 'function', function: { name: toolCall.function.name, arguments: toolCall.function.arguments } }] });
	else out += chunk({ content: p.text });
	out += chunk({}, finish) + `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: 0, model: MODEL, choices: [], usage })}\n\n` + 'data: [DONE]\n\n';
	return out;
}

createServer((req, res) => {
	let body = '';
	req.on('data', (d) => (body += d));
	req.on('end', () => {
		requests++;
		const url = req.url ?? '';
		if (req.method === 'GET' && /\/models\/?$/.test(url)) {
			log('GET models');
			res.writeHead(200, { 'content-type': 'application/json' });
			return res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model', created: 0, owned_by: 'simulation' }] }));
		}
		if (req.method === 'POST' && /\/chat\/completions\/?$/.test(url)) {
			let j = {};
			try { j = JSON.parse(body || '{}'); } catch {}
			const p = plan(j.messages ?? [], j.tools ?? []);
			const shown = JSON.stringify(p.args ?? {}).replace(/"code":"[^"]+"/, '"code":"<redacted>"'); // never print pairing codes or tokens
			log(`chat: ${(j.messages ?? []).length} msgs, ${(j.tools ?? []).length} tools, stream=${!!j.stream} → ${p.tool ? `${p.tool} ${shown}` : `text "${p.text?.slice(0, 80)}"`}`);
			if (j.stream) {
				res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
				return res.end(completion(p, true));
			}
			res.writeHead(200, { 'content-type': 'application/json' });
			return res.end(completion(p, false));
		}
		log(`unhandled ${req.method} ${url} body=${body.slice(0, 200)}`);
		res.writeHead(404, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ error: { message: 'not found', type: 'simulation' } }));
	});
}).listen(PORT, '127.0.0.1', () => log(`SIMULATED MODEL listening on 127.0.0.1:${PORT}`));

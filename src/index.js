// Entry point. Static files are served from /public; only WebSockets reach this code.
export { Hub } from './hub.js';
export { Room } from './room.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/ws/')) return env.ASSETS.fetch(request);
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (pathname === '/ws/hub') return env.HUB.get(env.HUB.idFromName('hub')).fetch(request);
    const room = pathname.match(/^\/ws\/room\/([A-Z0-9]{8})$/);
    if (room) return env.ROOM.get(env.ROOM.idFromName(room[1])).fetch(request);
    return new Response('Not found', { status: 404 });
  },
};

// Calls tab. Voice/video calling is NOT implemented, and nothing here is simulated.
import { icon, esc } from "./utils.js";

export function mountCalls(container) {
  container.innerHTML = `<div class="page tab-page"><header class="topbar big"><h1>Calls</h1></header>
    <div class="page-body"><div class="empty">${icon("calls", 48)}<span class="tag soon">Coming soon</span><h3>Voice &amp; video calls aren't available yet</h3>
    <p>Real calls need a WebRTC signaling flow plus STUN/TURN relay servers. Free public TURN servers are unreliable and rate-limited, so GBZ Chat does not fake calls or show a made-up call history.</p>
    <p class="muted">Technical requirement: a TURN service (self-hosted coturn or a paid provider) and a signaling channel (Firestore can carry SDP offers/answers once TURN credentials exist). See README → "Calls".</p></div></div></div>`;
  return () => {};
}

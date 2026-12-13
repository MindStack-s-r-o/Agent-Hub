import { agentInfo, type AgentId } from '../shared/agents.js';

// The mark of the agent a chat runs on, shown in the sidebar rows, the Attach list and the New Session dialog.
// Plain glyphs drawn here (no vendor logos), coloured by the --agent-<id> variables through currentColor. Built with
// createElementNS: the page CSP allows no inline markup or style attributes, and none are needed.

const NS = 'http://www.w3.org/2000/svg';

/** A ten-ray spark: a star polygon whose inner points sit close to the centre, so the rays taper to a point. */
const spark = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 20; i++) {
    const r = i % 2 === 0 ? 7.2 : 1.7;
    const a = (Math.PI / 10) * i - Math.PI / 2;
    pts.push(`${(8 + r * Math.cos(a)).toFixed(2)} ${(8 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z`;
})();

const shapes: Record<AgentId, { d: string; fill: boolean }[]> = {
  claude: [{ d: spark, fill: true }],
  // A terminal prompt in a rounded square.
  codex: [
    { d: 'M4.5 1.75h7a2.75 2.75 0 0 1 2.75 2.75v7a2.75 2.75 0 0 1-2.75 2.75h-7a2.75 2.75 0 0 1-2.75-2.75v-7A2.75 2.75 0 0 1 4.5 1.75Z', fill: false },
    { d: 'M5 6l2.25 2L5 10M8.75 10.25h2.5', fill: false },
  ],
};

/**
 * The agent's icon. With `label` it is an image named after the agent (where nothing next to it says which agent it is);
 * without, it is decoration beside text that already names the agent.
 */
export function agentIcon(id: AgentId, label = true): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `agent-icon agent-${id}`);
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', agentInfo(id).label);
  } else svg.setAttribute('aria-hidden', 'true');
  for (const s of shapes[id]) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', s.d);
    if (s.fill) {
      p.setAttribute('fill', 'currentColor');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '0.6');
      p.setAttribute('stroke-linejoin', 'round');
    } else {
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '1.4');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    }
    svg.append(p);
  }
  return svg;
}

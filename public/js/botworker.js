// Thinks for the bots away from the screen, so animation stays smooth.
import { chooseMove } from '../shared/bots.js';

onmessage = ({ data: { id, m, seat, level } }) => {
  postMessage({ id, move: chooseMove(m, seat, level) });
};

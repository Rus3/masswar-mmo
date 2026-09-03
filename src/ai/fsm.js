// MassWar — generic finite state machine helper (Phase 7: TZ v0.6 §9.3).
//
// Tiny, pure-data FSM. No I/O, no timers, no game state — just an
// `(initialState, transitions)` factory. A "transition" is an event
// that fires from the current state; the table maps
// `{ state: { event: nextState } }`. An undefined transition leaves
// the FSM in the same state (the caller can use this as a guard).
//
// Usage:
//
//   const fsm = createFSM('PATROL', {
//     PATROL:    { SPOT_ENEMY: 'ENGAGE',  TICK: 'PATROL' },
//     ENGAGE:    { ENEMY_LOST: 'PATROL',  TICK: 'ENGAGE' },
//     RETREAT:   { SAFE:       'PATROL',  TICK: 'RETREAT' },
//   });
//   fsm.state;            // 'PATROL'
//   fsm.dispatch('TICK'); // 'PATROL' (no change)
//   fsm.dispatch('SPOT_ENEMY'); // 'ENGAGE'
//
// The `fsm` object is mutable in-place (so `dispatch` is O(1) and we
// don't allocate a new wrapper per call). The reference can be stashed
// on a player (`p.fsm`) or on a short-lived local. There is no
// `unsubscribe` / `close` — when the owner is GC'd, the FSM goes with
// it.
function createFSM(initialState, transitions) {
  let state = initialState;
  const t = transitions || {};
  return {
    get state() { return state; },
    // Dispatch an event. If the current state has a handler for the
    // event, transition to the next state and return the new state.
    // Otherwise (undefined transition), leave the state alone and
    // return the unchanged state — callers can branch on the return
    // value if they care.
    dispatch(event) {
      const next = t[state] && t[state][event];
      if (next) state = next;
      return state;
    },
    // For tests / debugging — return the current state without
    // dispatching anything. Equivalent to reading `.state`.
    snapshot() { return state; },
  };
}

module.exports = { createFSM };

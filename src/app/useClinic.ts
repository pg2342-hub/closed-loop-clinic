"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Clinic } from "../core/clinic";
import type { Command } from "../core/commands";
import { seedClinic, NOW } from "../core/seed";

// The visitor's own actions are stored as a command log and replayed on top of
// the seeded day: the same event-sourcing idea the app is built on.
type Action = { t: "cmd"; cmd: Command; actor: string } | { t: "advance"; to: string };
const KEY = "closed-loop-clinic:v1";

function build(actions: Action[]) {
  const { clinic, must, scenario, blocked } = seedClinic();
  const kept: Action[] = [];
  for (const a of actions) {
    try {
      if (a.t === "cmd") clinic.run(a.cmd, a.actor);
      else clinic.advance(a.to);
      kept.push(a);
    } catch {
      /* an action that no longer applies is dropped */
    }
  }
  return { clinic, must, scenario, blocked, kept };
}

export function useClinic() {
  const [state, setState] = useState(() => build([]));
  const actions = useRef<Action[]>([]);
  const [version, setVersion] = useState(0);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Action[];
      if (saved.length) {
        const s = build(saved);
        actions.current = s.kept;
        setState(s);
        setVersion((v) => v + 1);
      }
    } catch {
      /* fresh start */
    }
  }, []);

  const save = () => localStorage.setItem(KEY, JSON.stringify(actions.current));

  const run = useCallback((cmds: Command[], actor = "NP Rivera", okText?: string) => {
    const clinic: Clinic = state.clinic;
    const done: Action[] = [];
    try {
      for (const cmd of cmds) {
        clinic.run(cmd, actor);
        done.push({ t: "cmd", cmd, actor });
      }
      if (okText) setToast({ text: okText });
    } catch (e) {
      // All or nothing: a refused step undoes the steps before it in the same click.
      setToast({ text: (e as Error).message, err: true });
      if (done.length) setState(build(actions.current));
      setVersion((v) => v + 1);
      return;
    }
    actions.current.push(...done);
    save();
    setVersion((v) => v + 1);
  }, [state]);

  const advance = useCallback((minutes: number) => {
    const to = new Date(Date.parse(state.clinic.now) + minutes * 60000).toISOString();
    state.clinic.advance(to);
    actions.current.push({ t: "advance", to });
    save();
    setToast(null);
    setVersion((v) => v + 1);
  }, [state]);

  const reset = useCallback(() => {
    localStorage.removeItem(KEY);
    actions.current = [];
    setState(build([]));
    setToast(null);
    setVersion((v) => v + 1);
  }, []);

  const events = useMemo(() => state.clinic.events, [state, version]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, events, now: state.clinic.now, startNow: NOW, run, advance, reset, toast, setToast, version, edited: actions.current.length > 0 };
}

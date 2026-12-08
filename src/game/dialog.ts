import { $ } from '../ui/dom';
import { state } from './state';

/** A dialogue choice: shown as a button after the last line. Number keys 1-9 pick them too. */
export interface Choice { label: string; act: () => void }

export function openDialog(speaker: string, lines: string[], onEnd?: () => void, choices?: Choice[]): void {
  state.dialog = { speaker, lines, i: 0, onEnd, choices };
  $('dialog').classList.remove('hidden');
  $('dSpeaker').textContent = speaker;
  show();
}

function show(): void {
  const d = state.dialog!;
  $('dText').textContent = d.lines[d.i];
  const last = d.i === d.lines.length - 1, box = $('dChoices');
  box.replaceChildren();
  const asking = last && !!d.choices?.length;
  $('dialog').classList.toggle('asking', asking);
  if (!asking) return;
  d.choices!.forEach((c, n) => {
    const b = document.createElement('button');
    b.id = `choice_${n}`;
    b.textContent = `${n + 1}. ${c.label}`;
    b.onclick = e => { e.stopPropagation(); choose(n); };
    box.append(b);
  });
}

/** Pick choice n (0-based) while the choices are showing. */
export function choose(n: number): void {
  const d = state.dialog;
  if (!d?.choices || d.i !== d.lines.length - 1 || !d.choices[n]) return;
  closeDialog();
  d.choices[n].act();
}

export function closeDialog(): void {
  $('dialog').classList.add('hidden');
  state.dialog = null;
}

export function advanceDialog(): void {
  const d = state.dialog; if (!d) return;
  if (d.choices?.length && d.i === d.lines.length - 1) return; // waiting for a choice
  d.i++;
  if (d.i >= d.lines.length) {
    closeDialog();
    d.onEnd?.();
    return;
  }
  show();
}

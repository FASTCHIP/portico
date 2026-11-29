import {t as trUi} from "../uiLang";
import { useEffect, useState } from "react";
type Prompt = { id: string; peer: string; prompts: { prompt: string; echo: boolean }[] };
export default function AuthChallenge() {
  const [p, setP] = useState<Prompt | null>(null),
    [answers, setAnswers] = useState<string[]>([]);
  useEffect(
    () =>
      window.portico.auth.onPrompt((q) => {
        setAnswers(q ? q.prompts.map(() => "") : []);
        setP(q);
      }),
    [],
  );
  if (!p) return null;
  const finish = (value: string[] | null) => {
    window.portico.auth.answer(p.id, value);
    setP(null);
    setAnswers([]);
  };
  return (
    <div className="modal-backdrop">
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={trUi("SSH authentication")}
        onSubmit={(e) => {
          e.preventDefault();
          finish(answers);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") finish(null);
        }}
      >
        <div className="modal-title">SSH authentication · {p.peer}</div>
        <p>{trUi("The server supplied these questions. Enter only credentials intended for this host.")}</p>
        {p.prompts.map((item, i) => (
          <label key={i}>
            {item.prompt}
            <input
              autoFocus={i === 0}
              autoComplete="off"
              type={item.echo ? "text" : "password"}
              value={answers[i] ?? ""}
              onChange={(e) => setAnswers(answers.map((a, k) => (k === i ? e.target.value : a)))}
            />
          </label>
        ))}
        <div className="modal-buttons">
          <button type="button" onClick={() => finish(null)}>{trUi("Cancel")}</button>
          <button type="submit">{trUi("Answer")}</button>
        </div>
      </form>
    </div>
  );
}

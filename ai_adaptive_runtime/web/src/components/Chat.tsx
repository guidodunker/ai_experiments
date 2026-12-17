import { useEffect, useRef } from 'react';
import type { ChatEntry } from '../state.ts';

interface ChatProps {
  entries: ChatEntry[];
  pending: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
  onRetry: () => void;
}

export function Chat({ entries, pending, draft, onDraft, onSend, onRetry }: ChatProps) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries.length, pending]);

  const submit = () => {
    const text = draft.trim();
    if (text && !pending) onSend(text);
  };

  return (
    <aside className="chat">
      <div className="messages">
        {entries.length === 0 && (
          <p className="hint">
            Beschreibe, was die Spezifikation leisten oder was sich ändern soll, zum Beispiel: „Füge eine Operation zum Stornieren hinzu.“
          </p>
        )}
        {entries.map((entry, index) => (
          <div key={index} className={`message ${entry.role}${entry.error ? ' error' : ''}`}>
            <div className="content">{entry.content}</div>
            {entry.role === 'assistant' && !entry.error && (
              <div className="meta">
                {entry.proposal ? 'Vorschlag rechts · ' : ''}
                {entry.tokens} Tokens · {(entry.costUsd ?? 0).toFixed(4)} USD
              </div>
            )}
            {entry.error && index === entries.length - 1 && (
              <button onClick={onRetry} disabled={pending}>
                Erneut senden
              </button>
            )}
          </div>
        ))}
        {pending && <div className="message assistant pending">Die KI arbeitet …</div>}
        <div ref={end} />
      </div>
      <div className="composer">
        <textarea
          value={draft}
          rows={4}
          placeholder="Nachricht an die KI (Enter sendet, Umschalt+Enter für eine neue Zeile)"
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button className="primary" onClick={submit} disabled={pending || draft.trim() === ''}>
          Senden
        </button>
      </div>
    </aside>
  );
}

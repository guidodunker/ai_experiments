interface ConfirmDialogProps {
  text: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({ text, confirmLabel, onConfirm, onClose }: ConfirmDialogProps) {
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog" onClick={(event) => event.stopPropagation()}>
        <p>{text}</p>
        <div className="dialog-actions">
          <button onClick={onClose}>Abbrechen</button>
          <button autoFocus onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

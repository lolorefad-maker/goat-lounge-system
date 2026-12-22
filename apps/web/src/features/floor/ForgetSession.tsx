import { useState } from 'react';
import { Ban } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { useAction } from '../../components/ui/feedback';
import { Modal } from '../../components/ui/overlays';
import { Field, Input } from '../../components/ui/primitives';
import { useT } from '../../i18n';
import { post } from '../../lib/api';

/** "Pay or forget": the other way to close a device. It is cancelled with its orders, on the record (manager PIN for a cashier). */
export function ForgetDialog({ sessionId, stationName, onClose, onDone }: { sessionId: string; stationName: string; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const [reason, setReason] = useState('');
  const { busy, run } = useAction();
  const forget = async () => {
    const why = reason.trim();
    const ok = await run(
      (pin) => post(`/api/sessions/${sessionId}/void`, { reason: why.length >= 3 ? why : [t('forget.noReason'), why].filter(Boolean).join(' · '), withItems: true, approvalPin: pin }),
      { success: t('forget.done') },
    );
    if (ok) onDone();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('forget.title', { name: stationName })}
      description={t('forget.body')}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>{t('common.back')}</Button>
          <Button variant="danger" loading={busy} onClick={forget}>
            {t('forget.confirm')}
          </Button>
        </>
      }
    >
      <Field label={t('forget.reason')} htmlFor="forget-reason">
        <Input id="forget-reason" value={reason} maxLength={150} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

export function ForgetButton({ sessionId, stationName, onDone, block, size = 'md' }: { sessionId: string; stationName: string; onDone: () => void; block?: boolean; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size={size} block={block} className="text-danger" icon={<Ban className="size-4" />} onClick={() => setOpen(true)}>
        {t('forget.button')}
      </Button>
      {open && <ForgetDialog sessionId={sessionId} stationName={stationName} onClose={() => setOpen(false)} onDone={() => (setOpen(false), onDone())} />}
    </>
  );
}

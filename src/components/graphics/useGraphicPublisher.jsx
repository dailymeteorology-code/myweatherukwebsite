/* Everything the admin does to a forecast graphic (31 Dec 2026): add (one, or several pictures in one go), update, correct, replace the
   picture, change when it ends, move to the archive. The home page's section and the Active Graphics page both work through this, so the
   tool is the same in both. `sheet` is what to draw; it stays empty until something is opened. */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { mwuk } from '@/api/mwuk';
import { lazyPage } from '@/lib/lazyPage';
import { recordOf, ukInputAt } from '@/components/graphics/graphicForm';

/* only the admin ever opens it, so visitors are not sent it */
const GraphicSheet = lazyPage(() => import('@/components/graphics/GraphicSheet'), { fallback: null });

const Graphic = () => mwuk.entities.WeatherGraphic;
const nameOf = (g) => g.title || 'The graphic';

export default function useGraphicPublisher({ active = [] } = {}) {
  const [open, setOpen] = useState(null);                    // { mode, initial } | null
  const [files, setFiles] = useState([]);                    // the pictures still to be added, this one first
  const [step, setStep] = useState({ at: 1, of: 1 });
  const [last, setLast] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);                    // the id of the graphic being changed from its own buttons
  const client = useQueryClient();
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['forecasts'] }), client.invalidateQueries({ queryKey: ['graphics-archive'] })]);

  /* every graphic there has been, to start a new one from: asked for when the sheet opens */
  const { data: all = [] } = useQuery({
    queryKey: ['graphics-archive'], queryFn: () => mwuk.entities.WeatherGraphic.list('-created_date'), enabled: open?.mode === 'add',
  });
  const past = all.filter((g) => g.published !== false && !g.graphic_tool_state && g.title);

  const openNew = (list = []) => {
    const pics = [...list].filter((f) => f.type?.startsWith('image/'));
    if (list.length && !pics.length) { toast.error('Those are not pictures. Use a PNG or JPG of the graphic.'); return; }
    setError(''); setLast(null); setFiles(pics); setStep({ at: 1, of: Math.max(1, pics.length) }); setOpen({ mode: 'add', initial: null });
  };
  const openEdit = (g) => { setError(''); setFiles([]); setStep({ at: 1, of: 1 }); setOpen({ mode: 'edit', initial: g }); };
  const close = () => { setError(''); setOpen(null); setFiles([]); };
  const addMore = (more) => { setFiles((f) => [f[0] ?? null, ...f.slice(1), ...more]); setStep((s) => ({ ...s, of: s.of + more.length })); };

  const upload = async (file) => {
    if (!file) return undefined;
    setUploading(true); setError('');
    try { return (await mwuk.uploadFile(file)).file_url; } catch (e) {
      setError(e?.message || 'The image upload failed. Please try again.');
      return undefined;
    } finally { setUploading(false); }
  };

  const save = async (form, { correct = false } = {}) => {
    if (saving) return;                                      // a second click would publish it twice
    setSaving(true); setError('');
    try {
      const was = open.initial;
      if (open.mode === 'edit' && correct) {
        await Graphic().update(was.id, recordOf(form, { clear: true }));
      } else if (open.mode === 'edit') {
        await Graphic().create({
          ...recordOf(form), is_forecast: true, published: true, update_reason: form.update_reason || undefined,
          forecast_update_label: form.update_label?.trim() || 'Update', is_initial_forecast: false, parent_forecast_id: was.id,
        });
        /* the one it updates stays on record as the first forecast; once the update is out, so that a failure leaves it as it was */
        await Graphic().update(was.id, { forecast_update_label: was.forecast_update_label || 'Initial Forecast', is_archived: false, is_initial_forecast: true })
          .catch((e) => console.warn('[graphics] the first forecast was not marked as such:', e?.message));
      } else {
        await Graphic().create({ ...recordOf(form), is_forecast: true, published: true, is_initial_forecast: form.is_initial_forecast || false });
        if (form.is_continuation && form.parent_graphic_id) {
          await Graphic().update(form.parent_graphic_id, { is_archived: true }).catch(() => toast.error('The graphic this one continues was not archived. Archive it by hand.'));
        }
        (await import('@/components/graphics/GraphicSheet')).clearDraft();
      }
      refresh();
      toast.success(correct ? 'Corrected' : open.mode === 'edit' ? 'The update is out' : 'Published');
      if (open.mode === 'add' && files.length > 1) { setLast(form); setFiles((f) => f.slice(1)); setStep((s) => ({ ...s, at: s.at + 1 })); } else close();
    } catch (e) {
      /* the sheet stays open with everything that was typed */
      setError(e?.message || 'Could not save the graphic. Please try again.');
    } finally { setSaving(false); }
  };

  /* a change from the graphic's own buttons */
  const change = async (id, work, failed) => {
    setBusy(id);
    try { await work(); await refresh(); return true; } catch (e) { toast.error(`${failed}: ${e?.message || 'please try again'}`); return false; } finally { setBusy(null); }
  };
  const replaceImage = (g, file) => change(g.id, async () => {
    if (!file?.type?.startsWith('image/')) throw new Error('that is not a picture');
    const { file_url } = await mwuk.uploadFile(file);
    await Graphic().update(g.id, { image_url: file_url });
    toast.success('The picture is replaced');
  }, 'The picture was not replaced');
  /* what a graphic updated goes with it: left behind, it would be back on the home page */
  const archive = async (g, earlier = []) => {
    const ids = [g, ...earlier].map((x) => x.id), put = (v) => Promise.all(ids.map((id) => Graphic().update(id, { is_archived: v })));
    const done = await change(g.id, () => put(true), 'The graphic was not archived');
    if (done) toast(`${nameOf(g)} is in the archive`, { duration: 10000, action: { label: 'Undo', onClick: () => change(g.id, () => put(false), 'It could not be put back') } });
  };
  /* `earlier`: what it updated, given when it ends now, so that those end with it */
  const endAt = async (g, ms, words, earlier = []) => {
    const all = [g, ...earlier].map((x) => [x.id, x.expires_at || null]), set = (to) => Promise.all(all.map(([id, was]) => Graphic().update(id, { expires_at: to === undefined ? was : to })));
    const done = await change(g.id, () => set(ukInputAt(ms)), 'The end time was not changed');
    if (done) toast(words, { duration: 10000, action: { label: 'Undo', onClick: () => change(g.id, () => set(undefined), 'It could not be changed back') } });
  };

  const sheet = open && (
    <GraphicSheet key={open.mode === 'edit' ? open.initial.id : `new-${step.at}`} mode={open.mode} initial={open.initial} file={files[0] || null} step={step} last={last}
      onMore={addMore} onClose={close} onSave={save} uploading={uploading} onUploadFile={upload} active={active} past={past} saving={saving} error={error} />
  );
  return { sheet, openNew, openEdit, replaceImage, archive, endAt, busy, isOpen: !!open };
}

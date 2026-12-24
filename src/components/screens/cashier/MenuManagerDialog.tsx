'use client';

import { Flame, ImageIcon, Loader2, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/origin/ConfirmDialog';
import { notify } from '@/components/origin/notify';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { apiPost } from '@/lib/api/client';
import type { ApiMenuItem, MenuResponse } from '@/lib/api/types';
import { failureMessage } from '@/lib/error-messages';
import { formatBirr } from '@/lib/format';
import { DEFAULT_DISH_COLOR } from '@/lib/screens/kds-board';
import { cn } from '@/lib/utils';
import { ScreenDialog } from '../ScreenDialog';
import { toActionResult } from '../hooks';

const IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/gif';

interface Form {
  id: number | null;
  name: string;
  price: string;
  category: string;
  description: string;
  showPublic: boolean;
  file: File | null;
  /** The photo already on the item, when editing. */
  currentImage: string | null;
}

const blank: Form = { id: null, name: '', price: '', category: '', description: '', showPublic: false, file: null, currentImage: null };

/** A colour picker that saves once, when the person has chosen (the `change` event), not on every drag. */
function ColorField({ value, label, onCommit }: { value: string; label: string; onCommit: (color: string) => void }) {
  const ref = useRef<HTMLInputElement | null>(null);
  const commit = useRef(onCommit);
  useEffect(() => {
    commit.current = onCommit;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = () => commit.current(el.value);
    el.addEventListener('change', handler);
    return () => el.removeEventListener('change', handler);
  }, []);
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      {label}
      <input ref={ref} type="color" key={value} defaultValue={value} className="h-9 w-12 cursor-pointer rounded-control border border-line bg-card" />
    </label>
  );
}

/** Menu manager (PORT_PLAN.md 20.4 C52 to C56): add, edit and delete items, and the stock, public and kitchen switches. */
export function MenuManagerDialog({ menu, itemId, onClose, onChanged }: { menu: MenuResponse | null; itemId?: number; onClose: () => void; onChanged: () => void }) {
  const [form, setForm] = useState<Form>(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ApiMenuItem | null>(null);
  /** The one item the list is narrowed to (opened from the global search), or null for all of them. */
  const [onlyId, setOnlyId] = useState(itemId ?? null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);

  // The object URL of a chosen photo is made when it is chosen and revoked when it is replaced, reset or the dialog closes.
  function setPreviewUrl(url: string | null) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreview(url);
  }
  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );

  const all = [...(menu?.items ?? [])].sort((a, b) => b.id - a.id);
  const only = all.find((item) => item.id === onlyId);
  // An item that has since been deleted leaves the whole list.
  const items = only ? [only] : all;
  // The list sits under the form: bring the searched item into view once it is there.
  const reveal = useCallback((row: HTMLLIElement | null) => row?.scrollIntoView({ block: 'nearest' }), []);
  const shownPreview = form.file ? preview : form.currentImage;

  function reset() {
    setForm(blank);
    setPreviewUrl(null);
    setError(null);
    if (fileInput.current) fileInput.current.value = '';
  }

  function edit(item: ApiMenuItem) {
    reset();
    setForm({ id: item.id, name: item.name, price: String(item.price_cents / 100), category: item.category, description: item.description, showPublic: item.show_public, file: null, currentImage: item.image });
  }

  async function save() {
    setError(null);
    const name = form.name.trim();
    const category = form.category.trim();
    const price = form.price.trim();
    if (!name || !category || price === '' || Number.isNaN(Number(price))) return setError('Fill in the name, the category and a price (0 is allowed for a free item).');
    if (Number(price) < 0) return setError('The price cannot be negative. Use 0 for a free item.');
    const fd = new FormData();
    if (form.id) fd.set('id', String(form.id));
    fd.set('name', name);
    fd.set('price', price);
    fd.set('category', category);
    fd.set('description', form.description.trim());
    fd.set('show_public', form.showPublic ? '1' : '0');
    if (form.file) fd.set('image', form.file);
    setBusy(true);
    const result = await apiPost('menu', fd);
    setBusy(false);
    if (result.ok) {
      reset();
      onChanged();
    } else if (result.error !== 'not_authenticated') {
      setError(`Could not save the item. ${failureMessage(result)}`);
    }
  }

  async function act(path: string, body?: unknown) {
    const result = await apiPost(path, body);
    if (!result.ok && result.error !== 'not_authenticated') notify.error(failureMessage(result));
    onChanged();
  }

  return (
    <ScreenDialog open onOpenChange={(open) => !open && onClose()} title="Menu manager" description="Add, edit and switch off items.">
      <form
        autoComplete="off"
        noValidate
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {form.id && (
          <p className="flex items-center justify-between gap-2 rounded-control border border-accent bg-hover px-3 py-2 text-sm text-accent">
            <span className="flex items-center gap-2">
              <Pencil aria-hidden className="size-4" />
              Editing: <b>{form.name || 'item'}</b>
            </span>
            <Button type="button" variant="link" size="sm" onClick={reset}>
              Cancel
            </Button>
          </p>
        )}
        <div className="flex items-center gap-3">
          {shownPreview ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local object URL or a menu photo
            <img src={shownPreview} alt="" className="size-[70px] shrink-0 rounded-control object-cover" />
          ) : (
            <div aria-hidden className="grid size-[70px] shrink-0 place-items-center rounded-control border border-dashed border-line text-muted-2">
              <ImageIcon />
            </div>
          )}
          <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => fileInput.current?.click()}>
            {form.file ? form.file.name : form.currentImage ? 'Change photo (optional)' : 'Choose item photo (optional)'}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={IMAGE_TYPES}
            className="sr-only"
            tabIndex={-1}
            aria-label="Item photo"
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              if (file) {
                setForm((f) => ({ ...f, file }));
                setPreviewUrl(URL.createObjectURL(file));
              }
            }}
          />
        </div>
        <Input aria-label="Item name" name="menu_item_name_field" placeholder="Item name" autoComplete="off" className="h-11" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Input aria-label="Price in Birr" name="menu_item_price_field" type="number" inputMode="decimal" min="0" step="any" placeholder="Price (Br)" autoComplete="off" className="h-11" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
        <Input aria-label="Category" name="menu_item_category_field" list="menu-categories" placeholder="Category" autoComplete="off" className="h-11" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
        <datalist id="menu-categories">
          {(menu?.categories ?? []).map((c) => (
            <option key={c.name} value={c.name} />
          ))}
        </datalist>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 size-5 accent-accent" checked={form.showPublic} onChange={(e) => setForm({ ...form, showPublic: e.target.checked })} />
          <span>
            Show on the public menu
            <span className="block text-xs text-muted">Unticked means the item is only visible in Manual order.</span>
          </span>
        </label>
        <Textarea aria-label="Description" placeholder="Description" className="min-h-16" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        {error && (
          <p role="alert" className="rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
            {error}
          </p>
        )}
        <Button type="submit" className="min-h-12" disabled={busy} aria-busy={busy}>
          {busy && <Loader2 aria-hidden className="animate-spin" />}
          {form.id ? 'Save changes' : 'Add to digital menu'}
        </Button>
      </form>

      {only && (
        <p className="flex items-center justify-between gap-2 text-sm text-muted">
          <span>Showing only {only.name}.</span>
          <Button type="button" variant="link" size="sm" onClick={() => setOnlyId(null)}>
            Show all items
          </Button>
        </p>
      )}

      <ul className="max-h-[320px] overflow-y-auto border-t border-line-2" aria-label="Menu items">
        {menu === null && <li className="py-3 text-sm text-muted">Loading the menu.</li>}
        {items.map((item) => (
          <li key={item.id} ref={item.id === only?.id ? reveal : undefined} className="grid gap-2 border-b border-line-2 py-3" data-testid="menu-row">
            <div className="flex items-start gap-3">
              {item.image ? (
                // eslint-disable-next-line @next/next/no-img-element -- a menu photo served by the app
                <img src={item.image} alt="" className="size-[52px] shrink-0 rounded-control object-cover" />
              ) : (
                <div aria-hidden className="grid size-[52px] shrink-0 place-items-center rounded-control border border-dashed border-line text-muted-2">
                  <ImageIcon className="size-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-accent">{item.name}</span>
                  <span className="flex shrink-0 gap-1">
                    <Button type="button" variant="ghost" size="icon-sm" className="size-10" aria-label={`Edit ${item.name}`} onClick={() => edit(item)}>
                      <Pencil aria-hidden />
                    </Button>
                    <Button type="button" variant="ghost" size="icon-sm" className="size-10 text-err" aria-label={`Delete ${item.name}`} onClick={() => setDeleting(item)}>
                      <Trash2 aria-hidden />
                    </Button>
                  </span>
                </div>
                <p className="text-xs text-muted">
                  {item.category} | {formatBirr(item.price_cents)}
                  {!item.image && <span className="ml-2 font-semibold text-err">No photo. Tap edit to add one.</span>}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" className={cn('min-h-10', !item.in_stock && 'border-err text-err')} onClick={() => void act(`menu/${item.id}/stock`)}>
                {item.in_stock ? 'In stock' : 'Out of stock'}
              </Button>
              <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={() => void act(`menu/${item.id}/public`)}>
                {item.show_public ? 'On public menu' : 'Manual order only'}
              </Button>
              {!item.category_sends_to_kitchen ? (
                <Button type="button" variant="outline" size="sm" className="min-h-10" disabled title="Drinks are never sent to the kitchen screen">
                  Not sent to kitchen (drink)
                </Button>
              ) : (
                <>
                  <Button type="button" variant="outline" size="sm" className="min-h-10" title="Send this item to the kitchen screen?" onClick={() => void act(`menu/${item.id}/kitchen`, { enabled: !item.kds_enabled })}>
                    {item.kds_enabled && <Flame aria-hidden />}
                    {item.kds_enabled ? 'Sent to kitchen' : 'Not sent to kitchen'}
                  </Button>
                  {item.kds_enabled && <ColorField value={item.kds_color || DEFAULT_DISH_COLOR} label="Kitchen colour" onCommit={(color) => void act(`menu/${item.id}/kitchen`, { color })} />}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete item"
        description={`Delete ${deleting?.name ?? 'this item'} permanently from the menu? Past orders keep their lines.`}
        confirmLabel="Delete item"
        destructive
        onConfirm={async () => {
          if (!deleting) return { ok: true };
          const result = await apiPost(`menu/${deleting.id}/delete`);
          if (result.ok) {
            if (form.id === deleting.id) reset();
            onChanged();
          }
          return toActionResult(result);
        }}
      />
    </ScreenDialog>
  );
}

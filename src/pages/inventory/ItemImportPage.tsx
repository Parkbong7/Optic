// Bulk upload of stock items: download the Excel template, fill it in, upload it, check the rows, then add them.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { AsyncButton, Button, Card, PageHeader, Status } from '../../components/ui/primitives';
import { Table, useToast } from '../../components/ui/forms';
import { importItems, saveFile, useDb } from '../../data/store';
import { inr } from '../../lib/format';
import { checkItems, itemTemplate } from '../../lib/itemImport';
import { SheetError, readSheet, type Rows } from '../../lib/sheet';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function ItemImportPage() {
  const s = useDb();
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; rows: Rows } | null>(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const { categories, brands } = s.masters;
  const check = useMemo(() => (file ? checkItems(file.rows, categories, brands, s.products) : null), [file, categories, brands, s.products]);
  const ready = check?.rows.filter((r) => !r.error) ?? [];
  const bad = check?.rows.filter((r) => r.error) ?? [];

  const choose = async (input: HTMLInputElement) => {
    const f = input.files?.[0];
    if (!f) return;
    setError('');
    setFile(null);
    try {
      setFile({ name: f.name, rows: await readSheet(f) });
    } catch (e) {
      setError(e instanceof SheetError ? e.message : 'This file could not be read. Use the template from this page.');
    }
    // So the same file can be chosen again after it was corrected.
    input.value = '';
  };

  const add = async () => {
    const items = ready.map((r) => r.item);
    setError('');
    setProgress({ done: 0, total: items.length });
    const r = await importItems(items, (done) => setProgress({ done, total: items.length }));
    setProgress(null);
    if (r.error) return setError(`${r.added ? `${r.added} of ${items.length} items were added, then it stopped: ` : ''}${r.error}${r.added ? ' Press the button again to add the rest.' : ''}`);
    toast.show(`${r.added} items added`);
    setFile(null);
  };

  const problem = error || check?.error;
  return (
    <>
      <Link to="/inventory" className="mb-2 inline-block font-semibold text-blue hover:underline max-md:hidden">Back to inventory</Link>
      <PageHeader ownTitle title="Bulk upload items" sub="Add many items at once from an Excel file." />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
        <div className="grid content-start gap-4">
          <Card title="1. Download the template">
            <p className="mb-3 text-sm text-mute">
              An Excel file with your categories and brands in drop-down lists. Fill one row for each item. Needed: <b>item name</b>, <b>category</b> and <b>selling price</b>.
            </p>
            <Button icon="inv" onClick={() => saveFile(itemTemplate(categories, brands), 'inventory-template.xlsx', XLSX)}>Download template</Button>
          </Card>
          <Card title="2. Upload the filled file">
            <p className="mb-3 text-sm text-mute">{file ? <>Loaded: <b className="break-all text-ink">{file.name}</b></> : 'An Excel (.xlsx) or CSV file.'}</p>
            <label className={`inline-flex min-h-11 items-center rounded-[9px] border border-line bg-white px-4 font-semibold focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue ${progress ? 'opacity-50' : 'cursor-pointer hover:border-blue hover:text-blue'}`}>
              {file ? 'Choose another file' : 'Choose file'}
              <input type="file" accept={`.xlsx,.csv,text/csv,${XLSX}`} disabled={!!progress} className="sr-only" onChange={(e) => void choose(e.target)} />
            </label>
            <p className="mt-3 text-sm text-mute">Only new items are added. Items already in your stock list are skipped, and their price and stock do not change.</p>
          </Card>
        </div>

        <Card title="3. Check and add">
          {problem && <p role="alert" className="mb-3 rounded-[9px] bg-badb p-3 text-sm font-semibold text-bad">{problem}</p>}
          {check?.rows.length ? (
            <>
              <p className="mb-3">
                <b>{ready.length}</b> of {check.rows.length} rows can be added.
                {bad.length > 0 && <> {bad.length} will be skipped.</>}
              </p>
              {bad.length > 0 && (
                <ul className="mb-3 max-h-52 list-disc overflow-y-auto pl-5 text-sm text-bad">
                  {bad.map((r) => <li key={r.line}>Row {r.line}{r.item.name && ` (${r.item.name})`}: {r.error}</li>)}
                </ul>
              )}
              <div className="mb-4">
                <AsyncButton variant="primary" busyText={progress ? `Adding ${progress.done} of ${progress.total}…` : 'Adding…'} disabled={!ready.length} onClick={add}>
                  Add {ready.length} items
                </AsyncButton>
              </div>
              <Table
                key={file?.name}
                phoneCols={3}
                heads={[{ label: 'Row', phone: 'field' }, { label: 'Item', phone: 'title' }, { label: 'Category', phone: 'sub' }, { label: 'Price', right: true, phone: 'end' }, 'GST', { label: 'Stock', right: true }, { label: 'Result', phone: 'tag' }]}
                rows={check.rows.map((r) => [
                  r.line,
                  <><b>{r.item.name || '-'}</b>{r.item.brand && <span className="block text-[13px] text-mute">{r.item.brand}</span>}</>,
                  r.item.cat || '-',
                  <span className="num">{Number.isFinite(r.item.price) ? inr(r.item.price, r.item.price % 1 ? 2 : 0) : '-'}</span>,
                  Number.isFinite(r.item.gst) ? `${r.item.gst}%` : '-',
                  <span className="num">{Number.isFinite(r.item.opening) ? r.item.opening : '-'}</span>,
                  r.error ? <Status label="Skipped" tone="bad" /> : <Status label="Ready" />,
                ])}
              />
            </>
          ) : (
            !problem && <p className="py-7 text-center text-mute">Choose the filled file to see its items here. Nothing is saved until you press Add.</p>
          )}
        </Card>
      </div>
    </>
  );
}

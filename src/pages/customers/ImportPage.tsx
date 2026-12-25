// Import existing customers (PDF p.6, phase 2). CSV only: .xlsx needs a parser library, which is pending approval.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, PageHeader, Status, SubmitButton } from '../../components/ui/primitives';
import { Table, useToast } from '../../components/ui/forms';
import { importCustomers, parseCustomerCsv } from '../../data/store';

const SAMPLE = 'name,phone,birth year,city\nAsha Raman,+91 98400 11111,1984,Chennai\nRavi Kumar,+91 98400 22222,1972,Madurai\n';

export function ImportPage() {
  const toast = useToast();
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const rows = useMemo(() => parseCustomerCsv(text), [text]);
  const ok = rows.filter((r) => !r.error).length;

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) {
      toast.show('Choose a .csv file. Excel files are not supported yet.');
      return;
    }
    setFileName(file.name);
    setText(await file.text());
  };

  const downloadSample = () => {
    const url = URL.createObjectURL(new Blob([SAMPLE], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'customers-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <Link to="/customers" className="mb-2 inline-block font-semibold text-blue hover:underline max-md:hidden">Back to customers</Link>
      <PageHeader ownTitle title="Import customers" sub="Bring in existing customers from a spreadsheet saved as CSV." />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <Card title="1. Choose the file">
          <div className="grid gap-3">
            <label className="block text-sm font-semibold">
              CSV file
              <input
                type="file"
                accept=".csv,text/csv"
                className="mt-1 block min-h-11 w-full text-sm"
                onChange={(e) => void readFile(e.target.files?.[0])}
              />
            </label>
            <p className="text-sm text-mute">
              Columns: <b>name</b>, <b>phone</b>, <b>birth year</b>, <b>city</b>. The first row must be the header.
              {fileName && <> Loaded: {fileName}.</>}
            </p>
            <div>
              <Button small icon="plus" onClick={downloadSample}>Download a sample file</Button>
            </div>
            <label className="block text-sm font-semibold">
              Or paste CSV here
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="mt-1 min-h-[140px] w-full rounded-[9px] border border-[#c3cfe4] p-3 font-mono text-sm"
                placeholder={SAMPLE}
              />
            </label>
          </div>
        </Card>

        <Card title="2. Check the rows">
          {rows.length ? (
            <>
              <Table
                heads={[{ label: 'Row', phone: 'field' }, { label: 'Name', phone: 'title' }, { label: 'Phone', phone: 'sub' }, 'Birth year', { label: 'Result', phone: 'tag' }]}
                rows={rows.map((r) => [
                  r.line,
                  r.name || '-',
                  r.phone || '-',
                  r.born || '-',
                  r.error ? <Status label="Skipped" tone="bad" /> : <Status label="Ready" />,
                ])}
              />
              <p className="mt-3 text-sm text-mute">
                {ok} of {rows.length} rows can be imported. Rows with a problem are skipped. Imported customers have no
                WhatsApp consent yet, so they get no reminders until consent is recorded.
              </p>
              {rows.some((r) => r.error) && (
                <ul className="mt-2 list-disc pl-5 text-sm text-bad">
                  {rows.filter((r) => r.error).map((r) => (
                    <li key={r.line}>Row {r.line}: {r.error}</li>
                  ))}
                </ul>
              )}
              <div className="mt-4">
                <SubmitButton
                  disabled={ok === 0}
                  onClick={(e) => {
                    e.preventDefault();
                    const n = importCustomers(rows);
                    toast.show(`${n} customers imported`);
                    setText('');
                    setFileName('');
                  }}
                >
                  Import {ok} customers
                </SubmitButton>
              </div>
            </>
          ) : (
            <p className="py-7 text-center text-mute">Choose a file or paste CSV to see the rows here.</p>
          )}
        </Card>
      </div>
    </>
  );
}

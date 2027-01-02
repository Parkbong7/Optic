// WhatsApp templates: what to submit in Meta for each shop, ready to copy.

import { useState } from 'react';
import { META_TEMPLATES, templatePreview, type MetaTemplate } from '../../functions/src/templates';
import { Button, Card, PageHeader, Pill, Table } from '../components/ui';

function Copy({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'' | 'done' | 'failed'>('');
  return (
    <Button
      small
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState('done');
        } catch {
          setState('failed');
        }
        window.setTimeout(() => setState(''), 2000);
      }}
    >
      {state === 'done' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy'}
    </Button>
  );
}

function TemplateCard({ t }: { t: MetaTemplate }) {
  return (
    <Card title={t.title} action={<Pill tone="blue">{t.category}</Pill>}>
      <p className="mb-4 text-mute">{t.when}</p>
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-mute">Name</span>
            <Copy text={t.name} label={`Copy the name ${t.name}`} />
          </div>
          <code className="block rounded-[9px] bg-wash px-3 py-2.5 [overflow-wrap:anywhere]">{t.name}</code>
          <div className="mt-4 mb-1.5 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-mute">Body</span>
            <Copy text={t.body} label={`Copy the body of ${t.name}`} />
          </div>
          <p className="rounded-[9px] bg-wash px-3 py-2.5 [overflow-wrap:anywhere]">{t.body}</p>
          <p className="mt-3 text-sm">
            <span className="font-semibold text-mute">Header:</span> {t.header}
          </p>
          {t.note && <p className="mt-1 text-sm text-mute">{t.note}</p>}
        </div>
        <div className="min-w-0">
          <Table heads={['Variable', 'What it is', 'Sample']} rows={t.vars.map((v, i) => [<code>{`{{${i + 1}}}`}</code>, v.what, v.sample])} empty="" />
          <p className="mt-4 mb-1.5 text-sm font-semibold text-mute">What the customer sees</p>
          <div className="rounded-2xl bg-blue2 p-3">
            <p className="rounded-[4px_14px_14px_14px] bg-white px-3.5 py-3 [overflow-wrap:anywhere]">
              {t.header === 'Document' && <span className="mb-1.5 block text-sm font-semibold text-mute">Bill PDF attached</span>}
              {templatePreview(t)}
            </p>
          </div>
        </div>
      </div>
    </Card>
  );
}

export function TemplatesPage() {
  return (
    <>
      <PageHeader
        title="WhatsApp templates"
        sub="Submit these in Meta for each shop's WhatsApp account, exactly as written. A message goes out only after Meta approves its template."
        action={
          <a
            className="inline-flex min-h-11 items-center rounded-[9px] border border-line bg-white px-4 font-semibold hover:bg-wash"
            href="https://business.facebook.com/wa/manage/message-templates/"
            target="_blank"
            rel="noreferrer"
          >
            Open WhatsApp Manager
          </a>
        }
      />
      <p className="mb-4 text-sm text-mute">
        Language: English. If Meta shows the code as en_US, enter en_US in the shop app under Settings, WhatsApp. If you use another template name, change it
        there too. This page does not show whether Meta has approved a template: check that in WhatsApp Manager.
      </p>
      <div className="grid gap-4">
        {META_TEMPLATES.map((t) => (
          <TemplateCard key={t.name} t={t} />
        ))}
      </div>
    </>
  );
}

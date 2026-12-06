import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, ErrorState } from '../design-system';
import { decodeDslPayload } from '../../../services/discovery/dslLink';
import { createV2Repository } from '../../../services/storage/v2/v2Repository';
import { migrateSceneDocument } from '../../domain/document/migration';
import { mintV2Id, savePageId, type V2StartIntent } from './v2Document';
import { BrandLoader } from './BrandLoader';
import { V2StateHero } from './V2StateHero';
import { V2StateShell } from './V2StateShell';
import './v2EditorPage.css';

/** Decode either an authored diagram or a complete document snapshot from the link fragment. */
export function V2FromDslPage({ format = 'dsl' }: { format?: 'dsl' | 'document' }): React.JSX.Element {
  const navigate = useNavigate();
  const { search } = useLocation();
  const [failure, setFailure] = useState<{ search: string; message: string } | null>(null);
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams(search);
    void decodeDslPayload(params.get('d')).then(async (source) => {
      if (!live) return;
      if (format === 'dsl') {
        const name = params.get('t')?.trim().slice(0, 200);
        navigate(`/d/${mintV2Id('doc')}`, { replace: true, state: { source, ...(name ? { name } : {}) } satisfies V2StartIntent });
        return;
      }
      const snapshot = migrateSceneDocument(JSON.parse(source));
      if (snapshot.success === false) throw new Error(snapshot.issues[0]?.message ?? 'The document is invalid.');
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)));
      const id = `doc-link-${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
      if (!live) return;
      // A later click on the same snapshot keeps any edits already saved in this browser.
      await createV2Repository(window.indexedDB).saveDocument(id, { ...snapshot.document, id }, 0, -1);
      if (live) {
        const pageId = params.get('p');
        savePageId(id, snapshot.document.pages.find((page) => page.id === pageId)?.id ?? null);
        navigate(`/d/${id}`, { replace: true });
      }
    }).catch((error: unknown) => {
      if (live) setFailure({ search, message: error instanceof Error ? error.message : 'This link could not be read.' });
    });
    return () => { live = false; };
  }, [search, navigate, format]);
  const subject = format === 'document' ? 'document' : 'diagram';
  return (
    <V2StateShell testId="v2-from-dsl">
      {failure?.search === search ? (
        <ErrorState hero={<V2StateHero kind="lost-link" />} title={`This ${subject} link could not be opened.`} description={failure.message}
          action={<Button variant="primary" onClick={() => navigate('/home')}>Back to home</Button>} />
      ) : (
        <div className="ofk-empty"><BrandLoader /><p className="ofk-caption" role="status">Opening {subject}…</p></div>
      )}
    </V2StateShell>
  );
}

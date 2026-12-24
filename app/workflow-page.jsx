'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { LogIn } from 'lucide-react';
import { api, state, toast } from '../web/client.js';
import { bindWorkspace, loadReports, loadWorkspace } from '../web/workspace.js';
import { useFloodSense } from './floodsense-provider.jsx';

export function WorkflowPage({ view }) {
  const { actor, ready, login } = useFloodSense();
  const root = useRef(null);
  const router = useRouter();
  const reports = view === 'reports';
  const allowed = actor && (reports ? actor.role === 'citizen' : actor.role !== 'citizen');

  useEffect(() => {
    if (!allowed) return;
    state.view = view;
    if (reports) {
      const refresh = () => loadReports({
        async showIncident(id) {
          try {
            await api(`/api/incidents/${id}`);
            router.push(`/?incident=${encodeURIComponent(id)}`);
          } catch (error) {
            toast(error.message === 'Incident not found.' ? 'This report is saved. Its incident is awaiting publishable evidence.' : error.message);
          }
        },
      });
      refresh();
      window.addEventListener('reports-updated', refresh);
      return () => {
        state.view = 'map';
        window.removeEventListener('reports-updated', refresh);
      };
    }
    const unbind = bindWorkspace(root.current);
    loadWorkspace();
    return () => {
      state.view = 'map';
      unbind();
    };
  }, [allowed, reports, router, view]);

  useEffect(() => {
    if (ready && actor && !allowed) router.replace(actor.role === 'citizen' ? '/reports' : '/workspace');
  }, [actor, allowed, ready, router]);

  const id = `${view}-view`;
  if (allowed) return <section id={id} ref={root} />;

  return (
    <section id={id}>
      <div className="hero workspace-hero">
        <div>
          <h1>{reports ? 'My reports' : 'Workspace'}</h1>
          <p>{ready ? 'Sign in to access this view.' : 'Checking your session…'}</p>
        </div>
      </div>
      {ready && !actor && (
        <button className="button primary" type="button" onClick={() => login()}>
          <LogIn aria-hidden="true" /> Sign in
        </button>
      )}
    </section>
  );
}

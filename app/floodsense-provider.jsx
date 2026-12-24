'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import { ClipboardList, LayoutDashboard, LogIn, Map, Plus, UserRound, Waves } from 'lucide-react';
import { get, initSession, state, toast } from '../web/client.js';
import { captureReport } from '../web/capture.js';
import { openAccount, openLogin } from '../web/dialogs.js';
import { resetWorkspace } from '../web/workspace.js';

const FloodSenseContext = createContext(null);
let initialSession;

export function useFloodSense() {
  return useContext(FloodSenseContext);
}

export function FloodSenseProvider({ children }) {
  const [actor, setActor] = useState(null);
  const [config, setConfig] = useState(null);
  const [ready, setReady] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    let active = true;
    const signOutListener = () => {
      resetWorkspace();
      setActor(null);
      router.push('/');
    };
    window.addEventListener('session-updated', signOutListener);
    initialSession ??= initSession().catch(error => toast(error.message));
    void initialSession.then(() => {
      if (!active) return;
      setConfig(state.config);
      setActor(state.actor);
      setReady(true);
    });
    return () => {
      active = false;
      window.removeEventListener('session-updated', signOutListener);
    };
  }, [router]);

  function login(continuation) {
    openLogin(nextActor => {
      get('#modal').close();
      resetWorkspace();
      setActor(nextActor);
      if (nextActor.role === 'citizen') {
        continuation?.();
      } else {
        router.push('/workspace');
      }
    });
  }

  function report() {
    const capture = () => captureReport({ onSuccess: () => {
      if (pathname === '/reports') window.dispatchEvent(new Event('reports-updated'));
      else router.push('/reports');
    } });
    if (!actor) return login(capture);
    if (actor.role === 'citizen') capture();
  }

  const responder = Boolean(actor && actor.role !== 'citizen');
  return (
    <FloodSenseContext.Provider value={{ actor, config, ready, login }}>
      <header className="topbar">
        <div className="header-inner">
          <Link className="brand" href="/" aria-label="FloodSense AI home">
            <span className="brand-icon"><Waves aria-hidden="true" /></span>
            <span>FloodSense<span className="brand-ai"> AI</span></span>
          </Link>
          <nav className="nav" aria-label="Main navigation">
            <Link href="/" data-nav="map" aria-current={pathname === '/' ? 'page' : undefined}>
              <Map aria-hidden="true" /> Flood map
            </Link>
            {responder ? (
              <Link href="/workspace" data-nav="workspace" aria-current={pathname === '/workspace' ? 'page' : undefined}>
                <LayoutDashboard aria-hidden="true" /> Workspace
              </Link>
            ) : (
              <Link href="/reports" data-nav="reports" aria-current={pathname === '/reports' ? 'page' : undefined}>
                <ClipboardList aria-hidden="true" /> My reports
              </Link>
            )}
          </nav>
          <div className="header-actions">
            <button className="button secondary" type="button" id="account-button" onClick={() => actor ? openAccount(actor) : login()}>
              {actor ? <UserRound aria-hidden="true" /> : <LogIn aria-hidden="true" />}
              <span>{actor ? actor.name.split(' ')[0] : 'Sign in'}</span>
            </button>
            {!responder && (
              <button className="button primary" type="button" id="report-button" onClick={report}>
                <Plus aria-hidden="true" /><span>Report flooding</span>
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="page">{children}</main>
      <dialog id="modal" aria-labelledby="modal-title"><div id="modal-content" /></dialog>
      <div id="toast" className="toast" role="status" aria-live="polite" hidden />
    </FloodSenseContext.Provider>
  );
}

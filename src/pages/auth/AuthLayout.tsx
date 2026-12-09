import { Check } from 'lucide-react';
import { Outlet } from 'react-router';
import { SkipLink } from '../../components/layout/AppShell';
import { Logo } from '../../components/ui/Logo';

const SAMPLE_CONTEXTS = [
  { name: 'Maya Okafor', meta: 'Personal account', mark: 'MO', color: '#f6f3ec', text: '#17150f', round: true, active: true },
  { name: 'Northside Pilates Studio', meta: 'Owner', mark: 'NP', color: '#0e7490', text: '#fff', round: false, active: false },
  { name: 'Brunswick Run Club', meta: 'Manager', mark: 'BR', color: '#c9401d', text: '#fff', round: false, active: false },
];

export default function AuthLayout() {
  return (
    // minmax(0,…) columns and min-w-0 below stop long demo-account text from widening the page on phones.
    <div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,0.92fr)]">
      <div className="flex min-w-0 flex-col px-4 sm:px-10">
        <SkipLink />
        <header className="flex h-[72px] items-center">
          <Logo />
        </header>
        <main id="main" className="flex flex-1 justify-center py-8 sm:items-center sm:py-12">
          <div className="w-full max-w-[400px] min-w-0 animate-rise">
            <Outlet />
          </div>
        </main>
      </div>

      <aside className="relative hidden overflow-hidden bg-ink p-12 text-paper lg:flex lg:flex-col lg:justify-between xl:p-16" aria-hidden="true">
        <p className="font-display text-[clamp(3rem,4.6vw,4.6rem)] leading-[0.95] font-semibold tracking-[-0.045em]">
          One login.
          <br />
          Every side
          <br />
          of <span className="text-ember">Joinio.</span>
        </p>

        <div className="max-w-sm">
          <div className="rounded-3xl bg-paper/[0.06] p-2.5 ring-1 ring-paper/10">
            {SAMPLE_CONTEXTS.map((c) => (
              <div key={c.name} className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${c.active ? 'bg-paper/[0.08]' : ''}`}>
                <span
                  className={`grid size-9 place-items-center text-xs font-semibold ${c.round ? 'rounded-full' : 'rounded-[10px]'}`}
                  style={{ background: c.color, color: c.text }}
                >
                  {c.mark}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{c.name}</span>
                  <span className="block text-xs text-paper/55">{c.meta}</span>
                </span>
                {c.active && <Check className="size-4 text-ember" />}
              </div>
            ))}
          </div>
          <p className="mt-5 text-[15px] leading-relaxed text-paper/65">
            Join a class as yourself. Switch to your studio to run one. Your personal account and every host you work with stay clearly
            separate.
          </p>
        </div>
      </aside>
    </div>
  );
}

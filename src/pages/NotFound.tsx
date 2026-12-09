import { PublicHeader } from '../components/layout/PublicHeader';
import { StatePanel } from '../components/StateViews';
import { ButtonLink } from '../components/ui/Button';

export default function NotFound() {
  return (
    <div className="min-h-dvh">
      <PublicHeader />
      <main id="main">
        <StatePanel title="This page doesn’t exist" actions={<ButtonLink to="/">Go to Joinio</ButtonLink>}>
          <p>The link may be old, or the address may have a typo.</p>
        </StatePanel>
      </main>
    </div>
  );
}

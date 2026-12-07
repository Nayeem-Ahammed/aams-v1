import { Link } from 'react-router-dom';
import { Card } from '../../components/Card';

export function NotFoundPage() {
  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <Card banner="Page Not Found">
        <p className="text-sm text-cou-text-muted">
          The page you requested could not be found in the Admission Portal.
        </p>
        <div className="mt-4">
          <Link
            to="/"
            className="inline-flex min-h-[40px] items-center rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
          >
            Go to Home Page
          </Link>
        </div>
      </Card>
    </div>
  );
}

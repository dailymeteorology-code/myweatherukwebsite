import { Link } from 'react-router-dom';
import { Home } from 'lucide-react';
import { useBarOver } from '@/components/app/sectionActive';

/** An address the site does not have. */
export default function PageNotFound() {
  useBarOver(true);                                      // a light page whatever the site's look: the phone's tab bar goes by it
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
      <div className="max-w-md w-full text-center space-y-6">
        <div className="space-y-2">
          <p className="text-7xl font-light text-slate-300">404</p>
          <div className="h-0.5 w-16 bg-slate-200 mx-auto" />
        </div>
        <div className="space-y-3">
          <h1 className="text-2xl font-medium text-slate-800">Page not found</h1>
          <p className="text-slate-600 leading-relaxed">This page does not exist. The address may be wrong or out of date.</p>
        </div>
        <Link to="/" className="inline-flex items-center px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 hover:border-slate-300">
          <Home className="w-4 h-4 mr-2" />Go to the home page
        </Link>
      </div>
    </div>
  );
}

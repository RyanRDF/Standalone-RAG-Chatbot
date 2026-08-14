import { redirect } from 'next/navigation';

/** /admin has no landing page of its own — the knowledge base is the home screen. */
export default function AdminIndexPage() {
  redirect('/admin/configuration');
}

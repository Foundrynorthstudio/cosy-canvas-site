import type { APIRoute } from 'astro';
import { parseStudioSession, STUDIO_COOKIE } from '../../../lib/journal-auth';
import { createStaffUser, type StaffRole } from '../../../lib/staff-store';

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const session = parseStudioSession(cookies.get(STUDIO_COOKIE)?.value);
  if (!session || session.role !== 'admin') {
    return redirect('/studio/login?error=invalid');
  }

  const form = await request.formData();
  const email = String(form.get('email') ?? '');
  const name = String(form.get('name') ?? '');
  const password = String(form.get('password') ?? '');
  const role = String(form.get('role') ?? 'crew') as StaffRole;

  try {
    await createStaffUser({ email, name, password, role: role === 'admin' ? 'admin' : 'crew' });
    return redirect('/studio/account?staff=1');
  } catch (error) {
    const message = encodeURIComponent((error as Error).message || 'Could not create login');
    return redirect(`/studio/account?staffError=${message}`);
  }
};

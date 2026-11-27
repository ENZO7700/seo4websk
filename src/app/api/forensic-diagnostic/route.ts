import { runForensicDiagnostic } from '@/services/forensicDiagnosticService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const url = typeof body?.url === 'string' ? body.url : '';
    const report = await runForensicDiagnostic(url);
    return Response.json(report);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Diagnostiku sa nepodarilo dokončiť. Skúste to znova.';
    return Response.json({ error: message }, { status: 400 });
  }
}

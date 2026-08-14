import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  getOrCreateDraftConfiguration,
  getPublishedConfiguration,
  listConfigurationVersions,
  publishDraftConfiguration,
  rollbackConfiguration,
  saveDraftConfiguration,
} from '@/core/configuration';
import { requirePermission } from '@/server/auth';

export async function GET(request: NextRequest) {
  const access = await requirePermission(request, 'view');
  if (access.denied) return access.denied;
  return NextResponse.json({
    draft: await getOrCreateDraftConfiguration(access.session.user.id),
    published: await getPublishedConfiguration(),
    versions: await listConfigurationVersions(),
  });
}

export async function PUT(request: NextRequest) {
  const access = await requirePermission(request, 'edit');
  if (access.denied) return access.denied;
  try {
    const draft = await saveDraftConfiguration(await request.json(), access.session.user.id);
    return NextResponse.json({ draft });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof z.ZodError ? error.issues : error instanceof Error ? error.message : 'Invalid configuration.' },
      { status: 400 }
    );
  }
}

export async function POST(request: NextRequest) {
  const access = await requirePermission(request, 'publish');
  if (access.denied) return access.denied;
  const body = (await request.json().catch(() => ({}))) as { action?: string; version?: number };
  try {
    if (body.action === 'publish') {
      return NextResponse.json({ published: await publishDraftConfiguration(access.session.user.id) });
    }
    if (body.action === 'rollback' && Number.isInteger(body.version)) {
      return NextResponse.json({ draft: await rollbackConfiguration(body.version!, access.session.user.id) });
    }
    return NextResponse.json({ error: 'Unknown configuration action.' }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Configuration action failed.' }, { status: 409 });
  }
}

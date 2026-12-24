import { getAppContext } from '../../../../src/server/context';
import { dispatchV1 } from '../../../../src/server/v1/router';
import { v1Routes } from '../../../../src/server/v1/routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ path: string[] }> };

async function handle(req: Request, { params }: RouteContext): Promise<Response> {
  const { path } = await params;
  return dispatchV1(await getAppContext(), req, v1Routes, path);
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };

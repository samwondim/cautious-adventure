import { getAppContext } from '../../../../src/server/context';
import { dispatchLegacy } from '../../../../src/server/legacy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ name: string }> };

async function handle(req: Request, { params }: RouteContext): Promise<Response> {
  const { name } = await params;
  return dispatchLegacy(await getAppContext(), req, name);
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };

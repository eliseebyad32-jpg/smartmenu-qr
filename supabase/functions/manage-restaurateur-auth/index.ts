import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface ProfileRow {
  id: string;
  username: string | null;
  full_name: string;
  email: string;
  role: 'super_admin' | 'restaurateur' | 'serveur';
  restaurant_id: string | null;
  is_active: boolean;
}

function serializeProfile(row: ProfileRow) {
  return {
    id: row.id,
    username: (row.username || row.email || '').trim(),
    full_name: row.full_name,
    email: (row.email || '').trim(),
    role: row.role,
    restaurant_id: row.restaurant_id ?? null,
    is_active: Boolean(row.is_active),
  };
}

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const configured = [
    ...(Deno.env.get('ALLOWED_ORIGINS') || '').split(','),
    Deno.env.get('APP_URL') || '',
  ]
    .map((s) => s.trim())
    .filter(Boolean);

  for (const item of configured) {
    try {
      if (new URL(item).origin === parsed.origin) return true;
    } catch {
      if (item === parsed.origin) return true;
    }
  }

  if (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
  ) {
    return true;
  }

  if (
    parsed.protocol === 'https:' &&
    (parsed.hostname.endsWith('.run.app') ||
      parsed.hostname.endsWith('.vercel.app') ||
      parsed.hostname.endsWith('.netlify.app'))
  ) {
    return true;
  }

  return false;
}

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-app-session-token',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders,
  });
}

async function verifySuperAdminCaller(
  req: Request,
  adminClient: SupabaseClient,
  anonKey: string
): Promise<{ ok: boolean; actorId?: string; reason?: string }> {
  const appSessionToken = (req.headers.get('x-app-session-token') || '').trim();
  if (appSessionToken) {
    const { data: isAdmin, error: rpcErr } = await adminClient.rpc('is_super_admin_actor', {
      p_session_token: appSessionToken,
    });
    if (!rpcErr && isAdmin === true) {
      const { data: actorId } = await adminClient.rpc('resolve_actor_profile_id', {
        p_session_token: appSessionToken,
      });
      return { ok: true, actorId: typeof actorId === 'string' ? actorId : undefined };
    }
  }

  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!bearerToken || (anonKey && bearerToken === anonKey)) {
    return { ok: false, reason: 'Session Super Admin requise.' };
  }

  const { data: userData, error: userErr } = await adminClient.auth.getUser(bearerToken);
  if (userErr || !userData?.user) {
    return { ok: false, reason: 'Jeton Supabase Auth invalide ou expiré.' };
  }

  const { data: profile, error: profErr } = await adminClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profErr || !profile) {
    return { ok: false, reason: 'Profil Super Admin introuvable.' };
  }

  if (String(profile.role).trim().toLowerCase() !== 'super_admin' || !profile.is_active) {
    return { ok: false, reason: 'Accès refusé : rôle super_admin actif requis.' };
  }

  return { ok: true, actorId: profile.id };
}

function deriveSafeUsername(rawUsername: string, email: string): string {
  const cleaned = rawUsername.trim().toLowerCase();
  if (cleaned.length >= 2 && cleaned.length <= 50) {
    return cleaned;
  }
  const localPart = email.split('@')[0] || 'restaurateur';
  const normalized = localPart
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 44);
  return normalized.length >= 2 ? normalized : `rest-${Date.now().toString(36)}`;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin');
  if (origin && !isAllowedOrigin(origin)) {
    return new Response(JSON.stringify({ ok: false, error: 'Origine non autorisée.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Vary: 'Origin' },
    });
  }

  const corsHeaders = buildCorsHeaders(origin);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'Méthode HTTP non autorisée.' }, corsHeaders);
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') || '').trim();

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(
      500,
      { ok: false, error: 'Configuration serveur Supabase incomplète sur l’Edge Function.' },
      corsHeaders
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const authCheck = await verifySuperAdminCaller(req, adminClient, anonKey);
  if (!authCheck.ok) {
    return jsonResponse(
      403,
      { ok: false, error: authCheck.reason || 'Permission refusée : Super Admin uniquement.' },
      corsHeaders
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(400, { ok: false, error: 'Corps JSON invalide.' }, corsHeaders);
  }

  const action = String(body.action || '').trim();

  try {
    if (action === 'create_restaurateur') {
      const requestedRole = String(body.role || 'restaurateur').trim().toLowerCase();
      const targetRole: 'restaurateur' | 'serveur' =
        requestedRole === 'serveur' ? 'serveur' : 'restaurateur';
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const fullNameInput = String(body.fullName || body.name || '').trim();
      const restaurantId = String(body.restaurantId || '').trim();
      const rawUsername = String(body.username || '').trim();
      const hasExplicitUsername = rawUsername.length >= 2;
      let username = deriveSafeUsername(rawUsername, email || `${targetRole}-${restaurantId}`);
      const fullName = fullNameInput || username;

      if (targetRole === 'restaurateur' && !EMAIL_RE.test(email)) {
        return jsonResponse(
          400,
          { ok: false, error: 'Une adresse e-mail valide est requise pour Supabase Authentication.' },
          corsHeaders
        );
      }
      if (email && !EMAIL_RE.test(email)) {
        return jsonResponse(
          400,
          { ok: false, error: 'Adresse e-mail invalide.' },
          corsHeaders
        );
      }
      if (password.length < 6 || password.length > 128) {
        return jsonResponse(
          400,
          { ok: false, error: 'Le mot de passe doit contenir au moins 6 caractères.' },
          corsHeaders
        );
      }
      if (!restaurantId) {
        return jsonResponse(
          400,
          { ok: false, error: 'Veuillez sélectionner un établissement assigné.' },
          corsHeaders
        );
      }

      const { data: restaurantRow, error: restErr } = await adminClient
        .from('restaurants')
        .select('id, name, owner_id')
        .eq('id', restaurantId)
        .maybeSingle();

      if (restErr || !restaurantRow) {
        return jsonResponse(
          404,
          { ok: false, error: 'Restaurant assigné introuvable.' },
          corsHeaders
        );
      }

      // Check existing email conflicts when an email was supplied
      if (email) {
        const { data: byEmailData, error: byEmailErr } = await adminClient
          .from('profiles')
          .select('id, username, email, role')
          .ilike('email', email);

        if (byEmailErr) {
          return jsonResponse(
            500,
            { ok: false, error: byEmailErr.message || 'Erreur DB.' },
            corsHeaders
          );
        }

        const emailMatch = (byEmailData || []).find(
          (p) => String(p.email || '').trim().toLowerCase() === email
        );
        if (emailMatch) {
          return jsonResponse(
            409,
            {
              ok: false,
              error:
                String(emailMatch.role || '').toLowerCase() === 'super_admin'
                  ? 'Cette adresse e-mail appartient déjà au compte Super Admin.'
                  : 'Cette adresse e-mail est déjà utilisée par un autre profil.',
            },
            corsHeaders
          );
        }
      }

      // Check username conflicts; if username was auto-derived (not typed manually), disambiguate automatically
      const { data: allUsernamesData, error: allUsernamesErr } = await adminClient
        .from('profiles')
        .select('id, username');

      if (allUsernamesErr) {
        return jsonResponse(
          500,
          { ok: false, error: allUsernamesErr.message || 'Erreur DB.' },
          corsHeaders
        );
      }

      const takenUsernames = new Set(
        (allUsernamesData || [])
          .map((p) => String(p.username || '').trim().toLowerCase())
          .filter(Boolean)
      );

      if (takenUsernames.has(username)) {
        if (hasExplicitUsername) {
          return jsonResponse(
            409,
            {
              ok: false,
              error: 'Cet identifiant est déjà utilisé par un autre profil.',
            },
            corsHeaders
          );
        }
        const base = username.slice(0, 42);
        let suffix = 2;
        while (takenUsernames.has(`${base}-${suffix}`)) {
          suffix += 1;
        }
        username = `${base}-${suffix}`;
      }

      let newUserId: string;
      let reusedOrphanAuth = false;
      let createdAuthUser = false;

      if (email) {
        const { data: existingAuthId, error: findAuthErr } = await adminClient.rpc(
          'service_find_auth_user_id_by_email',
          { p_email: email }
        );

        if (!findAuthErr && existingAuthId) {
          // Check if a profile already exists for this auth.users ID
          const { data: orphanProfileCheck } = await adminClient
            .from('profiles')
            .select('id, role')
            .eq('id', existingAuthId)
            .maybeSingle();

          if (orphanProfileCheck) {
            return jsonResponse(
              409,
              {
                ok: false,
                error:
                  'Un compte actif existe déjà dans Supabase Authentication pour cette adresse e-mail.',
              },
              corsHeaders
            );
          }

          // Safe recovery for an orphan auth.users record (no linked public.profiles row)
          const { data: updatedAuth, error: updAuthErr } = await adminClient.auth.admin.updateUserById(
            String(existingAuthId),
            {
              password,
              email_confirm: true,
              ban_duration: 'none',
              user_metadata: {
                full_name: fullName,
                username,
                role: targetRole,
                restaurant_id: restaurantId,
              },
            }
          );

          if (updAuthErr || !updatedAuth?.user) {
            return jsonResponse(
              409,
              {
                ok: false,
                error:
                  updAuthErr?.message ||
                  'Un compte existe déjà dans Supabase Authentication pour cette adresse e-mail.',
              },
              corsHeaders
            );
          }

          newUserId = updatedAuth.user.id;
          reusedOrphanAuth = true;
        } else {
          const { data: createdAuth, error: authCreateErr } = await adminClient.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
              full_name: fullName,
              username,
              role: targetRole,
              restaurant_id: restaurantId,
            },
          });

          if (authCreateErr || !createdAuth?.user) {
            const rawMsg = authCreateErr?.message || '';
            const friendly =
              rawMsg.toLowerCase().includes('already been registered') ||
              rawMsg.toLowerCase().includes('already exists')
                ? 'Un compte existe déjà dans Supabase Authentication pour cette adresse e-mail.'
                : rawMsg || 'Impossible de créer le compte dans Supabase Auth.';
            return jsonResponse(400, { ok: false, error: friendly }, corsHeaders);
          }

          newUserId = createdAuth.user.id;
          createdAuthUser = true;
        }
      } else {
        newUserId = crypto.randomUUID();
      }

      // Guard in case an auth trigger inserted a super_admin row (never overwrite super_admin)
      const { data: preExistingProfile } = await adminClient
        .from('profiles')
        .select('id, role')
        .eq('id', newUserId)
        .maybeSingle();

      if (preExistingProfile) {
        if (
          createdAuthUser &&
          !reusedOrphanAuth &&
          String(preExistingProfile.role).toLowerCase() !== 'super_admin'
        ) {
          await adminClient.auth.admin.deleteUser(newUserId).catch(() => null);
        }
        return jsonResponse(
          409,
          {
            ok: false,
            error: 'Un profil existe déjà pour cet utilisateur dans la base de données.',
          },
          corsHeaders
        );
      }

      const { data: insertedProfile, error: profInsertErr } = await adminClient
        .from('profiles')
        .insert({
          id: newUserId,
          username,
          full_name: fullName,
          email,
          role: targetRole,
          restaurant_id: restaurantId,
          is_active: true,
        })
        .select('id, username, full_name, email, role, restaurant_id, is_active')
        .single();

      if (profInsertErr || !insertedProfile) {
        if (createdAuthUser && !reusedOrphanAuth) {
          await adminClient.auth.admin.deleteUser(newUserId).catch(() => null);
        }
        return jsonResponse(
          500,
          {
            ok: false,
            error: profInsertErr?.message || 'Impossible de créer le profil associé.',
          },
          corsHeaders
        );
      }

      const { error: credErr } = await adminClient.rpc('service_sync_app_credential', {
        p_profile_id: newUserId,
        p_password: password,
        p_revoke_sessions: false,
      });
      if (credErr) {
        await adminClient.from('profiles').delete().eq('id', newUserId);
        if (createdAuthUser && !reusedOrphanAuth) {
          await adminClient.auth.admin.deleteUser(newUserId).catch(() => null);
        }
        return jsonResponse(500, { ok: false, error: credErr.message }, corsHeaders);
      }

      // Only Restaurateur accounts can be linked as restaurant owner_id (never Serveur accounts)
      if (targetRole === 'restaurateur') {
        let shouldAttachOwner = !restaurantRow.owner_id;
        if (restaurantRow.owner_id) {
          const { data: currentOwner } = await adminClient
            .from('profiles')
            .select('id, restaurant_id, is_active, role')
            .eq('id', restaurantRow.owner_id)
            .maybeSingle();
          if (
            !currentOwner ||
            currentOwner.role !== 'restaurateur' ||
            currentOwner.restaurant_id !== restaurantId ||
            !currentOwner.is_active
          ) {
            shouldAttachOwner = true;
          }
        }

        if (shouldAttachOwner) {
          await adminClient
            .from('restaurants')
            .update({ owner_id: newUserId })
            .eq('id', restaurantId);
        }
      }

      return jsonResponse(
        200,
        { ok: true, user: serializeProfile(insertedProfile as ProfileRow) },
        corsHeaders
      );
    }

    if (action === 'reset_password') {
      const userId = String(body.userId || '').trim();
      const newPassword = String(body.newPassword || '');

      if (!UUID_RE.test(userId)) {
        return jsonResponse(400, { ok: false, error: 'Identifiant utilisateur invalide.' }, corsHeaders);
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        return jsonResponse(
          400,
          { ok: false, error: 'Le mot de passe doit contenir au moins 6 caractères.' },
          corsHeaders
        );
      }

      const { data: targetProfile, error: profErr } = await adminClient
        .from('profiles')
        .select('id, username, full_name, email, role, restaurant_id, is_active')
        .eq('id', userId)
        .maybeSingle();

      if (profErr || !targetProfile) {
        return jsonResponse(404, { ok: false, error: 'Compte introuvable.' }, corsHeaders);
      }

      let finalUserId = targetProfile.id;
      const cleanEmail = String(targetProfile.email || '').trim().toLowerCase();
      const { data: existingAuthRes } = await adminClient.auth.admin.getUserById(finalUserId);

      if (existingAuthRes?.user) {
        const { error: updErr } = await adminClient.auth.admin.updateUserById(finalUserId, {
          password: newPassword,
          email_confirm: true,
          ...(EMAIL_RE.test(cleanEmail) ? { email: cleanEmail } : {}),
        });
        if (updErr) {
          return jsonResponse(400, { ok: false, error: updErr.message }, corsHeaders);
        }
      } else if (EMAIL_RE.test(cleanEmail)) {
        const { data: matchedAuthId } = await adminClient.rpc(
          'service_find_auth_user_id_by_email',
          { p_email: cleanEmail }
        );

        if (matchedAuthId) {
          const { error: recErr } = await adminClient.rpc('service_reconcile_profile_id', {
            p_old_profile_id: finalUserId,
            p_auth_user_id: matchedAuthId,
          });
          if (recErr) {
            return jsonResponse(500, { ok: false, error: recErr.message }, corsHeaders);
          }
          finalUserId = String(matchedAuthId);
          const { error: updErr } = await adminClient.auth.admin.updateUserById(finalUserId, {
            password: newPassword,
            email_confirm: true,
          });
          if (updErr) {
            return jsonResponse(400, { ok: false, error: updErr.message }, corsHeaders);
          }
        } else {
          const { data: createdAuth, error: createErr } = await adminClient.auth.admin.createUser({
            email: cleanEmail,
            password: newPassword,
            email_confirm: true,
            user_metadata: {
              full_name: targetProfile.full_name,
              username: targetProfile.username,
              role: targetProfile.role,
              restaurant_id: targetProfile.restaurant_id,
            },
          });
          if (createErr || !createdAuth?.user) {
            return jsonResponse(
              400,
              {
                ok: false,
                error: createErr?.message || 'Impossible de lier ce compte à Supabase Auth.',
              },
              corsHeaders
            );
          }
          const { error: recErr } = await adminClient.rpc('service_reconcile_profile_id', {
            p_old_profile_id: finalUserId,
            p_auth_user_id: createdAuth.user.id,
          });
          if (recErr) {
            await adminClient.auth.admin.deleteUser(createdAuth.user.id).catch(() => null);
            return jsonResponse(500, { ok: false, error: recErr.message }, corsHeaders);
          }
          finalUserId = createdAuth.user.id;
        }
      } else if (String(targetProfile.role).trim().toLowerCase() === 'restaurateur') {
        return jsonResponse(
          400,
          {
            ok: false,
            error:
              'Ce compte restaurateur ne possède pas encore d’adresse e-mail. Ajoutez son e-mail dans « Modifier » avant de réinitialiser son mot de passe.',
          },
          corsHeaders
        );
      }

      const { error: syncCredErr } = await adminClient.rpc('service_sync_app_credential', {
        p_profile_id: finalUserId,
        p_password: newPassword,
        p_revoke_sessions: true,
      });
      if (syncCredErr) {
        return jsonResponse(500, { ok: false, error: syncCredErr.message }, corsHeaders);
      }

      return jsonResponse(200, { ok: true, userId: finalUserId }, corsHeaders);
    }

    if (action === 'update_profile') {
      const userId = String(body.userId || '').trim();
      const username = String(body.username || '').trim().toLowerCase();
      const fullName = String(body.fullName || body.name || '').trim() || username;
      const email = String(body.email || '').trim().toLowerCase();
      const restaurantId =
        body.restaurantId === null || body.restaurantId === ''
          ? null
          : String(body.restaurantId).trim();

      if (!UUID_RE.test(userId)) {
        return jsonResponse(400, { ok: false, error: 'Identifiant utilisateur invalide.' }, corsHeaders);
      }
      if (username.length < 2 || username.length > 50) {
        return jsonResponse(
          400,
          { ok: false, error: 'Identifiant invalide (2 à 50 caractères).' },
          corsHeaders
        );
      }
      if (email && !EMAIL_RE.test(email)) {
        return jsonResponse(400, { ok: false, error: 'Adresse e-mail invalide.' }, corsHeaders);
      }

      const { data: existing, error: existErr } = await adminClient
        .from('profiles')
        .select('id, username, full_name, email, role, restaurant_id, is_active')
        .eq('id', userId)
        .maybeSingle();

      if (existErr || !existing) {
        return jsonResponse(404, { ok: false, error: 'Compte introuvable.' }, corsHeaders);
      }

      const { data: conflicts } = await adminClient
        .from('profiles')
        .select('id, username, email')
        .neq('id', userId);

      const dup = ((conflicts || []) as Array<{ id: string; username: string | null; email: string | null }>).find(
        (p) =>
          String(p.username || '').trim().toLowerCase() === username ||
          (email !== '' && String(p.email || '').trim().toLowerCase() === email)
      );
      if (dup) {
        return jsonResponse(
          409,
          { ok: false, error: 'Cet identifiant ou cette adresse e-mail est déjà utilisé.' },
          corsHeaders
        );
      }

      const isVenueStaff = existing.role === 'restaurateur' || existing.role === 'serveur';
      if (isVenueStaff && restaurantId) {
        const { data: restRow } = await adminClient
          .from('restaurants')
          .select('id')
          .eq('id', restaurantId)
          .maybeSingle();
        if (!restRow) {
          return jsonResponse(404, { ok: false, error: 'Restaurant assigné introuvable.' }, corsHeaders);
        }
      }

      if (email && EMAIL_RE.test(email)) {
        const { data: authUserRes } = await adminClient.auth.admin.getUserById(userId);
        if (authUserRes?.user) {
          const { error: authUpdErr } = await adminClient.auth.admin.updateUserById(userId, {
            email,
            email_confirm: true,
            user_metadata: {
              ...authUserRes.user.user_metadata,
              full_name: fullName,
              username,
              restaurant_id: isVenueStaff ? restaurantId : null,
            },
          });
          if (authUpdErr) {
            return jsonResponse(400, { ok: false, error: authUpdErr.message }, corsHeaders);
          }
        }
      }

      const { data: updated, error: profUpdErr } = await adminClient
        .from('profiles')
        .update({
          username,
          full_name: fullName,
          email,
          restaurant_id: isVenueStaff ? restaurantId : existing.restaurant_id,
        })
        .eq('id', userId)
        .select('id, username, full_name, email, role, restaurant_id, is_active')
        .single();

      if (profUpdErr || !updated) {
        return jsonResponse(
          500,
          { ok: false, error: profUpdErr?.message || 'Impossible de mettre à jour le profil.' },
          corsHeaders
        );
      }

      if (updated.role === 'restaurateur') {
        await adminClient
          .from('restaurants')
          .update({ owner_id: null })
          .eq('owner_id', userId)
          .neq('id', restaurantId || '');

        if (restaurantId) {
          await adminClient
            .from('restaurants')
            .update({ owner_id: userId })
            .eq('id', restaurantId)
            .is('owner_id', null);
        }
      }

      return jsonResponse(
        200,
        { ok: true, user: serializeProfile(updated as ProfileRow) },
        corsHeaders
      );
    }

    if (action === 'toggle_active') {
      const userId = String(body.userId || '').trim();
      const isActive = Boolean(body.isActive);

      if (!UUID_RE.test(userId)) {
        return jsonResponse(400, { ok: false, error: 'Identifiant utilisateur invalide.' }, corsHeaders);
      }
      if (authCheck.actorId && userId === authCheck.actorId && !isActive) {
        return jsonResponse(
          400,
          { ok: false, error: 'Impossible de désactiver votre propre compte Super Admin actif.' },
          corsHeaders
        );
      }

      const { error: profErr } = await adminClient
        .from('profiles')
        .update({ is_active: isActive })
        .eq('id', userId);
      if (profErr) {
        return jsonResponse(500, { ok: false, error: profErr.message }, corsHeaders);
      }

      const { data: authUserRes } = await adminClient.auth.admin.getUserById(userId);
      if (authUserRes?.user) {
        await adminClient.auth.admin.updateUserById(userId, {
          ban_duration: isActive ? 'none' : '876000h',
        });
      }

      if (!isActive) {
        await adminClient.from('app_sessions').delete().eq('profile_id', userId);
        await adminClient
          .from('app_refresh_tokens')
          .update({ revoked_at: new Date().toISOString() })
          .eq('profile_id', userId)
          .is('revoked_at', null);
      }

      return jsonResponse(200, { ok: true }, corsHeaders);
    }

    if (action === 'reassign_owner') {
      const userId = String(body.userId || '').trim();
      const restaurantId =
        body.restaurantId === null || body.restaurantId === ''
          ? null
          : String(body.restaurantId).trim();

      if (!UUID_RE.test(userId)) {
        return jsonResponse(400, { ok: false, error: 'Identifiant utilisateur invalide.' }, corsHeaders);
      }

      const { data: targetUser } = await adminClient
        .from('profiles')
        .select('id, role')
        .eq('id', userId)
        .maybeSingle();

      if (!targetUser || (targetUser.role !== 'restaurateur' && targetUser.role !== 'serveur')) {
        return jsonResponse(404, { ok: false, error: 'Compte introuvable.' }, corsHeaders);
      }

      const { error: profErr } = await adminClient
        .from('profiles')
        .update({ restaurant_id: restaurantId })
        .eq('id', userId)
        .in('role', ['restaurateur', 'serveur']);
      if (profErr) {
        return jsonResponse(500, { ok: false, error: profErr.message }, corsHeaders);
      }

      if (targetUser.role === 'restaurateur') {
        await adminClient
          .from('restaurants')
          .update({ owner_id: null })
          .eq('owner_id', userId)
          .neq('id', restaurantId || '');

        if (restaurantId) {
          await adminClient
            .from('restaurants')
            .update({ owner_id: userId })
            .eq('id', restaurantId)
            .is('owner_id', null);
        }
      }

      const { data: authUserRes } = await adminClient.auth.admin.getUserById(userId);
      if (authUserRes?.user) {
        await adminClient.auth.admin.updateUserById(userId, {
          user_metadata: {
            ...authUserRes.user.user_metadata,
            restaurant_id: restaurantId,
          },
        });
      }

      return jsonResponse(200, { ok: true }, corsHeaders);
    }

    if (action === 'reconcile_legacy') {
      const { data: profiles, error: listErr } = await adminClient
        .from('profiles')
        .select('id, username, full_name, email, role, restaurant_id, is_active')
        .eq('role', 'restaurateur');

      if (listErr) {
        return jsonResponse(500, { ok: false, error: listErr.message }, corsHeaders);
      }

      const restaurateurs = (profiles || []) as ProfileRow[];
      const emails = restaurateurs
        .map((p) => String(p.email || '').trim().toLowerCase())
        .filter((e) => EMAIL_RE.test(e));

      const { data: authMatches } =
        emails.length > 0
          ? await adminClient.rpc('service_list_auth_users_by_emails', { p_emails: emails })
          : { data: [] };

      const authByEmail = new Map<
        string,
        { id: string; email: string; email_confirmed_at: string | null }
      >();
      for (const row of (authMatches || []) as Array<{
        id: string;
        email: string;
        email_confirmed_at: string | null;
      }>) {
        authByEmail.set(String(row.email || '').trim().toLowerCase(), row);
      }

      let alignedWithAuth = 0;
      let reconciledIds = 0;
      let confirmedEmails = 0;
      let missingEmailCount = 0;
      const missingAuthEmails: string[] = [];

      for (const prof of restaurateurs) {
        const cleanEmail = String(prof.email || '').trim().toLowerCase();
        if (!EMAIL_RE.test(cleanEmail)) {
          missingEmailCount += 1;
          continue;
        }

        const matchedAuth = authByEmail.get(cleanEmail);
        if (!matchedAuth) {
          missingAuthEmails.push(cleanEmail);
          continue;
        }

        if (matchedAuth.id !== prof.id) {
          const { data: didReconcile } = await adminClient.rpc('service_reconcile_profile_id', {
            p_old_profile_id: prof.id,
            p_auth_user_id: matchedAuth.id,
          });
          if (didReconcile) reconciledIds += 1;
        } else {
          alignedWithAuth += 1;
        }

        if (prof.is_active && !matchedAuth.email_confirmed_at) {
          await adminClient.rpc('service_confirm_auth_user_email', {
            p_user_id: matchedAuth.id,
          });
          confirmedEmails += 1;
        }
      }

      return jsonResponse(
        200,
        {
          ok: true,
          summary: {
            totalRestaurateurs: restaurateurs.length,
            alignedWithAuth: alignedWithAuth + reconciledIds,
            reconciledIds,
            confirmedEmails,
            missingEmailCount,
            missingAuthUsersCount: missingAuthEmails.length,
            missingAuthEmails,
          },
        },
        corsHeaders
      );
    }

    return jsonResponse(400, { ok: false, error: `Action inconnue : ${action}` }, corsHeaders);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur interne Edge Function.';
    return jsonResponse(500, { ok: false, error: message }, corsHeaders);
  }
});

import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { validateRequest } from "twilio";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { parseSMS, isAnnouncedStartInFuture } from "@/lib/sms-parser";
import { normalizeMessageForDedup } from "@/lib/format";
import { maybeSendNotifications } from "@/lib/push-notifications";
import { updateGlobalStatus } from "@/lib/global-status";
import type { GlobalStatus } from "@/lib/types";

// GET method for testing/verification (Twilio webhooks use POST)
export async function GET() {
  return NextResponse.json(
    {
      message: "Webhook endpoint is active. Twilio should use POST method.",
      endpoint: "/api/webhook",
      method: "POST",
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    // Get the raw body for signature validation
    const formData = await request.formData();
    const body = Object.fromEntries(formData.entries());

    // Validate Twilio signature
    const twilioSignature = request.headers.get("x-twilio-signature");
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const webhookUrl = process.env.NEXT_PUBLIC_BASE_URL
      ? `${process.env.NEXT_PUBLIC_BASE_URL}/api/webhook`
      : request.url;

    if (!authToken) {
      console.error("TWILIO_AUTH_TOKEN not configured");
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      );
    }

    if (!twilioSignature) {
      console.error("Missing Twilio signature");
      return NextResponse.json(
        { error: "Missing signature" },
        { status: 401 }
      );
    }

    // Convert body to params object for validation
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(body)) {
      params[key] = String(value);
    }

    const isValid = validateRequest(
      authToken,
      twilioSignature,
      webhookUrl,
      params
    );

    if (!isValid) {
      console.error("Invalid Twilio signature");
      return NextResponse.json(
        { error: "Invalid signature" },
        { status: 401 }
      );
    }

    // Extract SMS content
    const smsBody = params.Body;
    const from = params.From;

    if (!smsBody) {
      return NextResponse.json(
        { error: "No message body" },
        { status: 400 }
      );
    }

    console.log(`Received SMS from ${from}: ${smsBody}`);
    console.log(`SMS body length: ${smsBody.length}, first 100 chars: ${smsBody.substring(0, 100)}`);

    // Parse the SMS
    const parsed = parseSMS(smsBody);

    console.log(`Parsed SMS type: ${parsed.type}, affected stations: ${parsed.affectedStations.length}, affected sections: ${parsed.affectedSections.length}`);

    // Ignore subscription/administrative messages
    if (parsed.type === "ignore") {
      console.log("Ignoring administrative message");
      return new NextResponse(
        '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
        {
          status: 200,
          headers: { "Content-Type": "application/xml" },
        }
      );
    }
    
    const db = getDb();
    const now = new Date();

    // Capture status before any change so we can detect transitions
    const prevStatusDoc = await db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get();
    const prevStatus: GlobalStatus = prevStatusDoc.data()?.globalStatus ?? "ok";

    if (parsed.type === "reprise" || parsed.type === "reprise_graduelle") {
      // Find every incident that belongs to an active chain, then cascade
      // resolution across the whole chain if the reprise overlaps ANY of its
      // members (active or already-superseded). This is necessary because we
      // no longer union sections when superseding — a late "service normal"
      // for an older segment must still close the chain it was part of.
      const activeIncidents = await db
        .collection(COLLECTIONS.INCIDENTS)
        .where("isActive", "==", true)
        .get();

      const reprisesections = new Set(parsed.affectedSections);
      const hasScope = reprisesections.size > 0;

      // Collect chainIds of every currently-active chain. Fall back to the
      // doc id for legacy incidents that don't have a chainId yet.
      const activeChainIds = new Set<string>();
      activeIncidents.docs.forEach((doc) => {
        const chainId: string = doc.data().chainId ?? doc.id;
        activeChainIds.add(chainId);
      });

      // Fetch every member of every active chain. Firestore `in` is limited
      // to 30 values, so chunk if needed.
      const chainIdList = [...activeChainIds];
      const chainMemberDocs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
      for (let i = 0; i < chainIdList.length; i += 30) {
        const chunk = chainIdList.slice(i, i + 30);
        if (chunk.length === 0) continue;
        const snap = await db
          .collection(COLLECTIONS.INCIDENTS)
          .where("chainId", "in", chunk)
          .get();
        chainMemberDocs.push(...snap.docs);
      }

      // Legacy incidents with no chainId won't be returned by the chainId
      // query above. Make sure the currently-active docs are also in the
      // pool so their legacy "chain of one" (chainId == doc.id) is covered.
      const seenIds = new Set(chainMemberDocs.map((d) => d.id));
      activeIncidents.docs.forEach((doc) => {
        if (!seenIds.has(doc.id)) {
          chainMemberDocs.push(doc);
          seenIds.add(doc.id);
        }
      });

      // Group members by chainId and decide which chains match the reprise.
      const membersByChain = new Map<
        string,
        FirebaseFirestore.QueryDocumentSnapshot[]
      >();
      for (const doc of chainMemberDocs) {
        const chainId: string = doc.data().chainId ?? doc.id;
        if (!activeChainIds.has(chainId)) continue; // only active chains
        const bucket = membersByChain.get(chainId) ?? [];
        bucket.push(doc);
        membersByChain.set(chainId, bucket);
      }

      const chainsToResolve = new Set<string>();
      for (const [chainId, members] of membersByChain) {
        // reprise_graduelle only resolves panne chains — perturbation chains stay active.
        if (parsed.type === "reprise_graduelle") {
          const hasPanne = members.some((m) => m.data().type === "panne");
          if (!hasPanne) continue;
        }

        if (!hasScope) {
          // Whole-network reprise resolves every matching chain.
          chainsToResolve.add(chainId);
          continue;
        }
        const overlaps = members.some((m) => {
          const sections: string[] = m.data().affectedSections ?? [];
          const stations: string[] = m.data().affectedStations ?? [];
          // A member with no parsed scope is a network-wide alert (e.g. a
          // scrape of "Interruption sur l'ensemble du réseau"): it overlaps
          // any reprise. Without this, such members escape the cascade and
          // stay active until the end-of-service sweep.
          if (sections.length === 0 && stations.length === 0) return true;
          return sections.some((s) => reprisesections.has(s));
        });
        if (overlaps) chainsToResolve.add(chainId);
      }

      const batch = db.batch();
      const resolvedSections = new Set<string>();

      // Chain the reprise event into the chain it resolves (fallback: fresh
      // chain when nothing was active) so the public history collapses the
      // whole sequence — panne, updates, reprise — into a single row with the
      // reprise visible in the event timeline, instead of a duplicate row.
      const resolvedChainId: string =
        chainsToResolve.values().next().value ?? randomUUID();

      // Record the reprise event as inactive (created before the resolution loop
      // so resolved incidents can reference it).
      const repriseRef = db.collection(COLLECTIONS.INCIDENTS).doc();

      for (const chainId of chainsToResolve) {
        const members = membersByChain.get(chainId) ?? [];
        for (const doc of members) {
          batch.update(doc.ref, {
            isActive: false,
            resolvedAt: now,
            resolvedByIncidentId: repriseRef.id,
          });
          const sections: string[] = doc.data().affectedSections ?? [];
          sections.forEach((s) => resolvedSections.add(s));
        }
      }

      batch.set(repriseRef, {
        rawMessage: smsBody,
        type: parsed.type,
        affectedSections: parsed.affectedSections,
        affectedStations: parsed.affectedStations,
        description: parsed.description,
        timestamp: now,
        resolvedAt: now,
        isActive: false,
        source: "twilio",
        chainId: resolvedChainId,
      });

      // For a gradual resumption, leave an active perturbation so that:
      // - global status stays "perturbation" (not "ok") until the final "service normal"
      // - if we were in panne, status drops to perturbation (correct)
      // - if we were already in perturbation, status is unchanged (no notification)
      // The final "service normal" reprise will resolve this incident and push to "ok".
      let graduelleChainId: string | undefined;
      if (parsed.type === "reprise_graduelle") {
        const graduelleRef = db.collection(COLLECTIONS.INCIDENTS).doc();
        // Inherit the chainId from the chain being resolved so the final reprise closes it.
        graduelleChainId = resolvedChainId;
        batch.set(graduelleRef, {
          rawMessage: smsBody,
          type: "perturbation",
          affectedSections: parsed.affectedSections,
          affectedStations: parsed.affectedStations,
          description: parsed.description,
          timestamp: now,
          resolvedAt: null,
          isActive: true,
          source: "twilio",
          chainId: graduelleChainId,
          previousIncidentId: null,
          supersededByIncidentId: null,
          resumptionTime: null,
        });
      }

      await batch.commit();

      // Notify against the full set of sections we just cleared so the push
      // layer sees every user that was affected by any member of the chain.
      const notifySections =
        resolvedSections.size > 0
          ? [...resolvedSections]
          : parsed.affectedSections;

      // Update global status then notify
      const newStatus = await updateGlobalStatus(db);
      await maybeSendNotifications(prevStatus, newStatus, notifySections, parsed.type);
    } else {
      // Check for duplicates before creating new incident.
      // Look for similar messages in the last 30 minutes.
      // Dedup runs BEFORE chaining so a repeated SMS doesn't churn the chain.
      const thirtyMinutesAgo = new Date(now.getTime() - 30 * 60 * 1000);
      const normalizedMessage = normalizeMessageForDedup(smsBody);

      const recentIncidents = await db
        .collection(COLLECTIONS.INCIDENTS)
        .where("timestamp", ">=", thirtyMinutesAgo)
        .where("source", "==", "twilio")
        .get();

      const isDuplicate = recentIncidents.docs.some((doc) => {
        const existingMessage = doc.data().rawMessage || "";
        const normalizedExisting = normalizeMessageForDedup(existingMessage);
        if (normalizedExisting === normalizedMessage) return true;
        const setA = new Set(normalizedMessage.split(" ").filter(Boolean));
        const setB = new Set(normalizedExisting.split(" ").filter(Boolean));
        if (setA.size === 0 || setB.size === 0) return false;
        const intersection = [...setA].filter((w) => setB.has(w)).length;
        return intersection / (setA.size + setB.size - intersection) >= 0.8;
      });

      if (isDuplicate) {
        console.log("Duplicate message detected, skipping incident creation");
        // Still update status in case other incidents changed
        await updateGlobalStatus(db);
      } else {
        // Chain supersession: if any incident is currently active, this new
        // alert replaces it. The predecessor is flipped to isActive:false
        // with supersededByIncidentId set, but resolvedAt stays null — it's
        // superseded, not resolved. The cascade in the reprise branch will
        // fill resolvedAt in when the whole chain eventually resolves.
        // Other active chains (e.g. a parallel scrape chain for the same
        // event) are merged into the continued chain: left apart they would
        // never resolve and would split one outage into several incidents in
        // the stats. Sections are NOT unioned: the frontend shows only the
        // latest alert's scope (per user preference).
        const activeIncidentsSnap = await db
          .collection(COLLECTIONS.INCIDENTS)
          .where("isActive", "==", true)
          .get();

        const newIncidentRef = db.collection(COLLECTIONS.INCIDENTS).doc();
        const batch = db.batch();

        let chainId: string;
        let previousIncidentId: string | null = null;

        // An SMS announcing a FUTURE interruption ("Interruption de service
        // dès 23h30…") must not extend the ongoing chain: service is implied
        // to run until the announced start, so the current incident is
        // resolved at the announcement time and the announcement opens a
        // fresh chain (e.g. an afternoon outage followed by a planned night
        // closure are two incidents, not one 9h chain).
        const startsFutureInterruption =
          parsed.futureStartTime != null &&
          isAnnouncedStartInFuture(parsed.futureStartTime, now);

        if (!activeIncidentsSnap.empty && !startsFutureInterruption) {
          // Most-recent active incident continues its chain.
          const predecessors = [...activeIncidentsSnap.docs].sort((a, b) => {
            const ta = a.data().timestamp?.toMillis?.() ?? 0;
            const tb = b.data().timestamp?.toMillis?.() ?? 0;
            return tb - ta;
          });
          const head = predecessors[0];
          chainId = head.data().chainId ?? head.id; // legacy fallback
          previousIncidentId = head.id;

          for (const doc of predecessors) {
            batch.update(doc.ref, {
              isActive: false,
              supersededByIncidentId: newIncidentRef.id,
              // resolvedAt intentionally left untouched (null).
              // Non-head active docs join the continued chain.
              ...(doc.id === head.id ? {} : { chainId }),
            });
          }

          // Merge every member of the other active chains (including their
          // already-inactive history docs) into the continued chain.
          const activeIds = new Set(predecessors.map((d) => d.id));
          const otherChainIds = new Set<string>();
          for (const doc of predecessors) {
            const c: string = doc.data().chainId ?? doc.id;
            if (c !== chainId) otherChainIds.add(c);
          }
          const otherChainIdList = [...otherChainIds].filter(
            // Legacy docs have no chainId field — the `in` query can't match
            // them, and their active doc was already updated above.
            (c) => predecessors.some((d) => d.data().chainId === c)
          );
          let merged = 0;
          for (let i = 0; i < otherChainIdList.length; i += 30) {
            const chunk = otherChainIdList.slice(i, i + 30);
            if (chunk.length === 0) continue;
            const membersSnap = await db
              .collection(COLLECTIONS.INCIDENTS)
              .where("chainId", "in", chunk)
              .get();
            for (const doc of membersSnap.docs) {
              if (activeIds.has(doc.id)) continue; // already updated above
              batch.update(doc.ref, { chainId });
              merged++;
            }
          }
          console.log(
            `Superseded ${predecessors.length} active incident(s) into chain ${chainId}` +
              (merged > 0 ? ` (merged ${merged} member(s) from superseded chains)` : "")
          );
        } else {
          // Future-interruption announcement: close the ongoing chain at the
          // announcement time — service runs until the announced start.
          if (startsFutureInterruption) {
            for (const doc of activeIncidentsSnap.docs) {
              batch.update(doc.ref, { isActive: false, resolvedAt: now });
            }
            console.log(
              `Future interruption announced for ${parsed.futureStartTime}: resolved ${activeIncidentsSnap.docs.length} active incident(s), starting a new chain`
            );
          }
          chainId = randomUUID();
        }

        batch.set(newIncidentRef, {
          rawMessage: smsBody,
          type: parsed.type,
          affectedSections: parsed.affectedSections,
          affectedStations: parsed.affectedStations,
          description: parsed.description,
          timestamp: now,
          resolvedAt: null,
          isActive: true,
          source: "twilio",
          chainId,
          previousIncidentId,
          supersededByIncidentId: null,
          resumptionTime: parsed.resumptionTime ?? null,
          futureStartTime: parsed.futureStartTime ?? null,
        });

        await batch.commit();

        // Update global status then notify
        const newStatus = await updateGlobalStatus(db);
        await maybeSendNotifications(prevStatus, newStatus, parsed.affectedSections, parsed.type);
      }
    }

    // Return TwiML response (empty, no reply needed)
    return new NextResponse(
      '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
      {
        status: 200,
        headers: {
          "Content-Type": "application/xml",
        },
      }
    );
  } catch (error) {
    console.error("Webhook error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

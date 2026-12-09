import {
  canAct,
  type AdminAction,
  type AdminPost,
  type AdminSnapshot,
  type AnalyticsPoint,
} from "@shared/admin";
import {
  canRestoreHeld,
  holdEndsAt,
  removalHoldState,
} from "@shared/removal-hold";

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86400000).toISOString();
const portrait = (name: string) => `/community/portrait-${name}.jpg`;
export function createDemo(): AdminSnapshot {
  const people = [
    [
      "Ava Mitchell",
      "ava.mitchell",
      portrait("ava"),
      "Building little things, finding big adventures.",
    ],
    [
      "Noah Carter",
      "noah.carter",
      "/community/portrait-noah.jpeg",
      "Outside is always a good idea.",
    ],
    [
      "Maya Chen",
      "mayachen",
      portrait("maya"),
      "Design, slow mornings & good coffee.",
    ],
    [
      "Jamie Wilson",
      "jamie.w",
      portrait("jamie"),
      "Stories from the everyday.",
    ],
    [
      "Lena Brooks",
      "lenabrooks",
      portrait("lena"),
      "Making space for creativity.",
    ],
    ["Oliver Reed", "oliver.reed", "", "Cycling through the city."],
    ["Isla Thompson", "isla.t", "", "A reader, a maker, a curious human."],
    ["Ethan Scott", "ethanscott", "", "Community over everything."],
    ["Sofia Rivera", "sofia.r", "", "Art is how I see the world."],
    ["Lucas Park", "lucaspark", "", "One trail at a time."],
    ["Amelia Gray", "ameliagray", "", "Music and the moments in between."],
    ["Henry James", "henry.j", "", "A little bit of everything."],
  ];
  const users: AdminSnapshot["users"] = people.map((p, i) => ({
    id: String(i + 1),
    name: p[0],
    handle: p[1],
    email: `${p[1]}@example.com`,
    avatar: p[2],
    bio: p[3],
    status: i === 7 ? "suspended" : "active",
    verified: [0, 1, 2, 4].includes(i),
    joinedAt: daysAgo(190 - i * 14),
    lastActiveAt: daysAgo(i / 15),
    posts: 14 + i * 17,
    circles: 2 + (i % 5),
    role: i === 0 ? "admin" : "user",
  }));
  const circleSeeds = [
    [
      "The Outdoor Club",
      "A space for fresh air, new trails and your next adventure.",
      "Outdoors",
      "/community/mountains.jpg",
      "#718569",
      "public",
      2840,
    ],
    [
      "Slow Coffee Society",
      "Good coffee. Better conversations. Take a moment with us.",
      "Lifestyle",
      "/community/coffee.jpeg",
      "#B89952",
      "public",
      1924,
    ],
    [
      "Creative Collective",
      "Share your process, find inspiration and make something new.",
      "Design",
      "/community/lake.jpg",
      "#8B8FAD",
      "private",
      1360,
    ],
    [
      "Through the Lens",
      "A community for people who see things a little differently.",
      "Photography",
      "/community/mountains.jpg",
      "#9E8177",
      "public",
      3186,
    ],
    [
      "Everyday Wellness",
      "Small steps toward a more balanced everyday.",
      "Fitness",
      "/community/lake.jpg",
      "#7B9278",
      "private",
      824,
    ],
    [
      "The Reading Room",
      "Good books and conversations that stay with you.",
      "Books",
      "/community/coffee.jpeg",
      "#B18568",
      "public",
      1672,
    ],
  ];
  const circles: AdminSnapshot["circles"] = circleSeeds.map((c, i) => ({
    id: String(i + 1),
    name: String(c[0]),
    description: String(c[1]),
    category: String(c[2]),
    image: String(c[3]),
    color: String(c[4]),
    privacy: c[5] as "public" | "private",
    members: Number(c[6]),
    posts: 124 + i * 68,
    status: i === 4 ? "paused" : "active",
    owner: users[i].name,
    createdAt: daysAgo(80 - i * 9),
    membership: users.slice(i, i + 5).map((u, j) => ({
      id: u.id,
      name: u.name,
      avatar: u.avatar,
      role:
        j === 0
          ? "owner"
          : j === 1
            ? "moderator"
            : j === 4
              ? "pending"
              : "member",
    })),
  }));
  const texts = [
    "The kind of morning that reminds you to slow down. Where is your next adventure taking you?",
    "Saturday ritual: one good cup, absolutely no rush. What are you brewing this weekend?",
    "A little colour study from the studio today. Sometimes the best ideas happen when you stop trying.",
    "The light was doing its thing. Had to stop and take it all in.",
    "Small wins count. A walk, a stretch, a moment just for yourself.",
    "Just finished this month’s book. That last chapter! Who else is ready to talk about it?",
    "Win a free phone! Click the link in my bio and share your account details to claim your prize.",
    "New trail, same sense of wonder. Can’t wait to see where this circle goes next.",
    "Someone copied my photos and is selling them without permission. Has anyone else seen this?",
  ];
  const posts: AdminSnapshot["posts"] = texts.map((text, i) => ({
    id: String(i + 1),
    authorId: users[i].id,
    author: users[i].name,
    avatar: users[i].avatar,
    text,
    image: i < 5 ? circles[i % 6].image : "",
    kind: i < 5 ? "photo" : "text",
    circle: circles[i % 6].name,
    circleId: circles[i % 6].id,
    status: "published",
    likes: 38 + i * 11,
    comments: 5 + i * 3,
    createdAt: daysAgo(i / 4),
  }));
  // Removed posts at different points in the 90-day hold: just removed, near
  // expiry, past the hold with an appeal still pending, and one that the purge
  // already deleted (only its record remains).
  holdPost(posts[8], 0.03);
  const heldSeeds: [string, number, AdminPost["kind"], boolean][] = [
    [
      "Selling my old gear, DM me for prices, cash only, no questions asked.",
      86,
      "photo",
      false,
    ],
    [
      "Filmed the whole meet-up. Watch until the end for the surprise.",
      95,
      "video",
      true,
    ],
    [
      "Follow this account for guaranteed returns on every trade.",
      120,
      "text",
      false,
    ],
  ];
  heldSeeds.forEach(([text, removedDaysAgo, kind, appealPending], j) => {
    const i = 9 + j;
    const post: AdminPost = {
      id: String(posts.length + 1),
      authorId: users[i].id,
      author: users[i].name,
      avatar: users[i].avatar,
      text,
      image: kind === "text" ? "" : circles[i % 6].image,
      kind,
      circle: circles[i % 6].name,
      circleId: circles[i % 6].id,
      status: "published",
      likes: 12 + j * 7,
      comments: 2 + j,
      createdAt: daysAgo(removedDaysAgo + 2),
    };
    holdPost(post, removedDaysAgo);
    post.appealPending = appealPending;
    posts.push(post);
  });
  const reportSeeds = [
    [
      "7",
      "Spam or scam",
      "Repeated promotional links requesting personal account details.",
      "high",
      8,
    ],
    [
      "9",
      "Copyright concern",
      "Reported use of original photography without permission.",
      "medium",
      3,
    ],
    [
      "4",
      "Harassment",
      "A member has reported targeted language in a post.",
      "high",
      4,
    ],
    [
      "8",
      "Misleading information",
      "Community members requested a factual review.",
      "low",
      2,
    ],
    [
      "6",
      "Off-topic content",
      "This post may not follow the circle’s community rules.",
      "low",
      1,
    ],
    [
      "3",
      "Spam or scam",
      "Repeated content was reviewed and kept.",
      "medium",
      2,
    ],
  ];
  const reports: AdminSnapshot["reports"] = reportSeeds.map((r, i) => {
    const p = posts[Number(r[0]) - 1];
    return {
      id: String(1042 - i),
      postId: p.id,
      subjectUserId: p.authorId,
      subject: p.author,
      reason: String(r[1]),
      details: String(r[2]),
      priority: r[3] as "high" | "medium" | "low",
      count: Number(r[4]),
      status: i === 5 ? "dismissed" : i === 1 ? "reviewing" : "open",
      createdAt: daysAgo(i / 12),
      reviewer: i === 5 ? "Demo operator" : "",
      note:
        i === 5
          ? "Reviewed against the community guidelines. No violation found."
          : "",
    };
  });
  const analytics: AnalyticsPoint[] = Array.from({ length: 90 }, (_, i) => {
    const date = daysAgo(89 - i).slice(0, 10);
    return {
      date,
      users: 58 + Math.round(i * 0.6) + Math.round(Math.sin(i * 0.71) * 20),
      posts: 210 + Math.round(i * 2.4) + Math.round(Math.sin(i * 0.5) * 80),
      circles: 2 + (i % 4),
      engagement:
        6800 + Math.round(i * 93) + Math.round(Math.sin(i * 0.38) * 500),
      reports: 8 + (i % 11),
    };
  });
  return purgeDemoHolds({
    actor: {
      id: "demo-operator",
      name: "Demo operator",
      role: "owner",
      openId: "demo-owner",
    },
    users,
    circles,
    posts,
    reports,
    streams: [
      {
        id: "1",
        title: "Golden hour on the ridge",
        host: "Noah Carter",
        circle: "The Outdoor Club",
        image: "/community/mountains.jpg",
        status: "live",
        liveNow: true,
        viewers: 248,
        startedAt: daysAgo(0.018),
        cohosts: [
          {
            name: "Ada Okonkwo",
            status: "active",
            invitedBy: "Noah Carter",
            joinedAt: daysAgo(0.01),
          },
          {
            name: "Sam Rivera",
            status: "left",
            invitedBy: "Noah Carter",
            joinedAt: daysAgo(0.02),
          },
        ],
        chatMutes: [{ name: "Guest viewer", mutedBy: "Ada Okonkwo" }],
      },
      {
        id: "2",
        title: "A little coffee & conversation",
        host: "Maya Chen",
        circle: "Slow Coffee Society",
        image: "/community/coffee.jpeg",
        status: "live",
        liveNow: true,
        viewers: 86,
        startedAt: daysAgo(0.011),
      },
      {
        id: "3",
        title: "Creative studio: behind the scenes",
        host: "Jamie Wilson",
        circle: "Creative Collective",
        image: "/community/lake.jpg",
        status: "ended",
        liveNow: false,
        viewers: 0,
        startedAt: daysAgo(1),
      },
    ],
    team: [
      {
        id: "demo-operator",
        name: "Demo operator",
        email: "owner@example.com",
        openId: "demo-owner",
        role: "owner",
        status: "active",
        lastActiveAt: daysAgo(0),
      },
      {
        id: "team-2",
        name: "Alex Morgan",
        email: "alex@example.com",
        openId: "demo-alex",
        role: "admin",
        status: "active",
        lastActiveAt: daysAgo(0.04),
      },
      {
        id: "team-3",
        name: "Jordan Lee",
        email: "jordan@example.com",
        openId: "demo-jordan",
        role: "moderator",
        status: "active",
        lastActiveAt: daysAgo(0.2),
      },
      {
        id: "team-4",
        name: "Sam Taylor",
        email: "sam@example.com",
        openId: "demo-sam",
        role: "analyst",
        status: "active",
        lastActiveAt: daysAgo(1),
      },
    ],
    audit: [
      {
        id: "a1",
        actor: "Alex Morgan",
        actorRole: "admin",
        action: "post.status",
        target: "Copyright concern · post #9",
        targetId: "9",
        note: "Removed pending a copyright review.",
        createdAt: daysAgo(0.03),
      },
      {
        id: "a2",
        actor: "Jordan Lee",
        actorRole: "moderator",
        action: "report.resolve",
        target: "Report #1037",
        targetId: "1037",
        note: "Reviewed against the community guidelines. No violation found.",
        createdAt: daysAgo(0.06),
      },
      {
        id: "a3",
        actor: "Alex Morgan",
        actorRole: "admin",
        action: "user.status",
        target: "Ethan Scott",
        targetId: "8",
        note: "Suspended for repeated community guideline violations.",
        createdAt: daysAgo(0.12),
      },
      {
        id: "a4",
        actor: "Demo operator",
        actorRole: "owner",
        action: "circle.status",
        target: "Everyday Wellness",
        targetId: "5",
        note: "Paused while community rules are updated.",
        createdAt: daysAgo(0.3),
      },
    ],
    settings: {
      appName: "Circles",
      supportEmail: "support@circles.example",
      description: "Find your people. Make your circle.",
      registrationsOpen: true,
      circleCreationEnabled: true,
      liveStreamingEnabled: true,
      maintenanceMode: false,
      maxUploadMb: 20,
      reportThreshold: 5,
    },
    analytics,
    totals: { users: 24895, circles: 386, posts: 142893, activeUsers: 18240 },
    connection: {
      mode: "demo",
      ready: true,
      writesReady: true,
      message:
        "Sample data only. Changes are saved in this browser and never affect the mobile app.",
    },
  });
}

/** Starts the 90-day hold on a post, as a removal does. */
function holdPost(
  post: AdminPost,
  removedDaysAgo: number,
  now: number = Date.now()
): void {
  const removedAt = new Date(now - removedDaysAgo * 86400000);
  post.status = "removed";
  post.removedAt = removedAt.toISOString();
  post.purgeAfter = holdEndsAt(removedAt).toISOString();
  post.purgedAt = null;
  post.appealPending = false;
  post.removalSource = "admin";
}

/**
 * The demo stand-in for the mobile purge job. Removed posts whose hold has
 * ended with no pending appeal are permanently deleted: their text and media
 * are dropped and only the moderation record (with purgedAt) remains. Removed
 * posts saved before the hold existed start their hold now.
 */
export function purgeDemoHolds(
  snapshot: AdminSnapshot,
  now: Date = new Date()
): AdminSnapshot {
  for (const post of snapshot.posts) {
    if (post.status !== "removed") continue;
    if (!post.removedAt || !post.purgeAfter) holdPost(post, 0, now.getTime());
    const state = removalHoldState(
      {
        purgeAfter: post.purgeAfter!,
        purgedAt: post.purgedAt,
        appealPending: post.appealPending,
      },
      now
    );
    if (state !== "due") continue;
    post.purgedAt = post.purgeAfter!;
    post.text = "";
    post.image = "";
    post.likes = 0;
    post.comments = 0;
  }
  return snapshot;
}
export function applyDemoAction(
  snapshot: AdminSnapshot,
  action: AdminAction
): AdminSnapshot {
  if (!canAct(snapshot.actor.role, action.type))
    throw new Error("Your role does not allow this action.");
  const note = action.note.trim();
  if (note.length < 5 || note.length > 500)
    throw new Error("Add a reason between 5 and 500 characters.");
  const next = structuredClone(snapshot);
  let target = "Platform settings";
  let targetId = "settings";
  const requireItem = <T extends { id: string }>(rows: T[], id: string) => {
    const row = rows.find(r => r.id === id);
    if (!row) throw new Error("This item no longer exists.");
    return row;
  };
  switch (action.type) {
    case "user.status": {
      const u = requireItem(next.users, action.id);
      if (u.role === "admin" || u.id === snapshot.actor.id)
        throw new Error("Administrator accounts cannot be suspended here.");
      u.status = action.value;
      target = u.name;
      targetId = u.id;
      break;
    }
    case "user.verify": {
      const u = requireItem(next.users, action.id);
      u.verified = action.value;
      target = u.name;
      targetId = u.id;
      break;
    }
    case "circle.status": {
      const c = requireItem(next.circles, action.id);
      c.status = action.value;
      target = c.name;
      targetId = c.id;
      break;
    }
    case "post.status": {
      const p = requireItem(next.posts, action.id);
      if (p.authorId === snapshot.actor.id)
        throw new Error("You cannot moderate your own content.");
      if (action.value === "removed") {
        if (p.status === "removed")
          throw new Error("This post is already removed.");
        holdPost(p, 0);
      } else {
        if (p.status !== "removed")
          throw new Error("This post is not removed.");
        const state = removalHoldState({
          purgeAfter: p.purgeAfter ?? new Date().toISOString(),
          purgedAt: p.purgedAt,
          appealPending: p.appealPending,
        });
        if (!canRestoreHeld(state))
          throw new Error(
            "This content was permanently deleted after its 90-day hold and cannot be restored."
          );
        if (p.removalSource === "author_deleted")
          throw new Error("A post its author deleted cannot be restored.");
        p.status = "published";
        delete p.removedAt;
        delete p.purgeAfter;
        delete p.purgedAt;
        delete p.appealPending;
        delete p.removalSource;
      }
      target = `Post #${p.id} · ${p.author}`;
      targetId = p.id;
      break;
    }
    case "report.resolve": {
      const r = requireItem(next.reports, action.id);
      if (r.subjectUserId === snapshot.actor.id)
        throw new Error("You cannot review reports about yourself.");
      if (["resolved", "dismissed"].includes(r.status))
        throw new Error("This report already has a final decision.");
      r.status = action.value;
      r.note = note;
      r.reviewer = snapshot.actor.name;
      target = `Report #${r.id}`;
      targetId = r.id;
      break;
    }
    case "stream.end": {
      const s = requireItem(next.streams, action.id);
      s.status = "ended";
      s.liveNow = false;
      s.viewers = 0;
      target = s.title;
      targetId = s.id;
      break;
    }
    case "settings.update": {
      const s = { ...action.value };
      if (
        !Number.isInteger(s.reportThreshold) ||
        s.reportThreshold < 1 ||
        s.reportThreshold > 100
      )
        throw new Error(
          "Report threshold must be an integer between 1 and 100."
        );
      if (
        !s.appName.trim() ||
        !/^\S+@\S+\.\S+$/.test(s.supportEmail) ||
        !Number.isInteger(s.maxUploadMb) ||
        s.maxUploadMb < 1 ||
        s.maxUploadMb > 20
      )
        throw new Error("Check the app name, email, and upload limit.");
      next.settings = s;
      break;
    }
    case "operator.save": {
      const v = action.value;
      if (
        !v.name.trim() ||
        !/^\S+@\S+\.\S+$/.test(v.email) ||
        !v.openId.trim() ||
        v.openId.trim().length > 64
      )
        throw new Error(
          "A name, valid email, and OpenID of at most 64 characters are required."
        );
      if (v.role === "owner")
        throw new Error(
          "Owner provisioning requires a database administrator."
        );
      const existing = action.id ? requireItem(next.team, action.id) : null;
      if (
        existing &&
        (existing.role === "owner" ||
          (Boolean(snapshot.actor.openId) &&
            existing.openId === snapshot.actor.openId))
      )
        throw new Error("Your own account and the owner are protected.");
      if (next.team.some(o => o.openId === v.openId && o.id !== existing?.id))
        throw new Error("This OAuth identity already has an operator account.");
      if (existing) Object.assign(existing, v);
      else
        next.team.push({
          id: crypto.randomUUID(),
          ...v,
          status: "active",
          lastActiveAt: daysAgo(0),
        });
      target = v.name;
      targetId = v.openId;
      break;
    }
    case "operator.revoke": {
      const o = requireItem(next.team, action.id);
      if (
        o.role === "owner" ||
        (Boolean(snapshot.actor.openId) && o.openId === snapshot.actor.openId)
      )
        throw new Error("Your own account and the owner are protected.");
      o.status = "revoked";
      target = o.name;
      targetId = o.id;
      break;
    }
  }
  next.audit.unshift({
    id: crypto.randomUUID(),
    actor: snapshot.actor.name,
    actorRole: snapshot.actor.role,
    action: action.type,
    target,
    targetId,
    note,
    createdAt: new Date().toISOString(),
  });
  return purgeDemoHolds(next);
}
export function downloadCsv(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const quote = (value: unknown) => {
    let s = String(value ?? "");
    if (/^[=+@\-\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replaceAll('"', '""')}"`;
  };
  const csv =
    "\uFEFF" +
    [
      headers.map(quote).join(","),
      ...rows.map(row => headers.map(h => quote(row[h])).join(",")),
    ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8;" })
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

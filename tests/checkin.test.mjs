import test from "node:test";
import assert from "node:assert/strict";

import {
  CHECKIN_TASK_KEY,
  CROLI_OPS_CHECKIN_URL,
  CROLI_OPS_HOME_URL,
  checkinCroliAccount,
  findCheckinTask,
  taskDone,
} from "../src/checkin.mjs";

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

function task(overrides = {}) {
  return {
    id: 1,
    key: CHECKIN_TASK_KEY,
    status: "in_progress",
    progress: 0,
    target: 1,
    milestones: [{ index: 0, count: 1, credits: 100, status: "locked" }],
    streak: { current: 2, longest: 2, nextBonusAt: 3, nextBonusCredits: 20 },
    ...overrides,
  };
}

function home(value = task(), programStatus = "active", enabled = true) {
  return {
    enabled,
    timezone: "Asia/Shanghai",
    programs: [
      {
        id: 1,
        key: CHECKIN_TASK_KEY,
        status: programStatus,
        tasks: [value],
      },
    ],
  };
}

test("finds daily-checkin inside the ops home task tree", () => {
  const found = findCheckinTask(home());
  assert.equal(found.task.key, CHECKIN_TASK_KEY);
  assert.equal(found.program.status, "active");
  assert.equal(findCheckinTask({ enabled: false, programs: [] }), null);
  assert.equal(findCheckinTask({ programs: [] }), null);
});

test("an already checked-in task is done without posting", async () => {
  let posts = 0;
  const fetchImpl = async (url, init) => {
    if (init?.method === "POST") posts += 1;
    assert.equal(url, CROLI_OPS_HOME_URL);
    return jsonResponse(
      home(
        task({
          status: "claimed",
          progress: 1,
          milestones: [{ index: 0, status: "claimed", credits: 100 }],
          streak: { current: 3, longest: 3 },
        }),
      ),
    );
  };

  const result = await checkinCroliAccount("token", { fetchImpl, env: {} });

  assert.equal(result.outcome, "done");
  assert.equal(result.streak, 3);
  assert.match(result.message, /今日已签到/);
  assert.match(result.message, /连续签到 3 天/);
  assert.equal(posts, 0);
});

test("claims a new check-in and reads the new streak back", async () => {
  let homeReads = 0;
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url === CROLI_OPS_CHECKIN_URL) {
      return jsonResponse({
        alreadyCheckedIn: false,
        creditsAwarded: 100,
        streak: { current: 3, longest: 3, nextBonusAt: 3, nextBonusCredits: 20 },
      });
    }
    assert.equal(url, CROLI_OPS_HOME_URL);
    homeReads += 1;
    return jsonResponse(
      homeReads === 1
        ? home()
        : home(
            task({
              status: "claimed",
              progress: 1,
              milestones: [{ index: 0, status: "claimed", credits: 100 }],
              streak: { current: 3, longest: 3 },
            }),
          ),
    );
  };

  const result = await checkinCroliAccount("token-claimed", {
    fetchImpl,
    env: {},
  });

  assert.equal(result.outcome, "claimed");
  assert.equal(result.credit, 100);
  assert.equal(result.streak, 3);
  assert.match(result.message, /签到成功，\+100 积分/);
  assert.match(result.message, /连续签到 3 天/);
  assert.equal(homeReads, 2);

  const post = calls.find((call) => call.url === CROLI_OPS_CHECKIN_URL);
  assert.equal(post.init.method, "POST");
  assert.deepEqual(JSON.parse(post.init.body), { taskId: 1 });
  assert.equal(post.init.headers.authorization, "Bearer token-claimed");
  assert.equal(post.init.headers["content-type"], "application/json");
  assert.match(post.init.headers["user-agent"], /Croli\/0\.0\.20/);
});

test("an alreadyCheckedIn response is done even when the readback is late", async () => {
  let homeReads = 0;
  const fetchImpl = async (url) => {
    if (url === CROLI_OPS_CHECKIN_URL) {
      return jsonResponse({ alreadyCheckedIn: true, creditsAwarded: 0 });
    }
    homeReads += 1;
    return jsonResponse(home());
  };

  const result = await checkinCroliAccount("token-already", {
    fetchImpl,
    env: {},
  });

  assert.equal(result.outcome, "done");
  assert.equal(result.credit, undefined);
  assert.equal(homeReads, 2);
});

test("reports inactive when the daily check-in task is missing or disabled", async () => {
  const missing = await checkinCroliAccount("token", {
    fetchImpl: async () => jsonResponse({ enabled: true, programs: [] }),
    env: {},
  });
  assert.equal(missing.outcome, "inactive");

  const disabled = await checkinCroliAccount("token", {
    fetchImpl: async () =>
      jsonResponse(home(task({ status: "inactive" }), "active")),
    env: {},
  });
  assert.equal(disabled.outcome, "inactive");
});

test("surfaces a 401 so the caller can refresh the account token", async () => {
  await assert.rejects(
    () =>
      checkinCroliAccount("expired-token", {
        fetchImpl: async () =>
          jsonResponse({ code: "unauthenticated", message: "unauthenticated" }, 401),
        env: {},
      }),
    (error) => error.status === 401 && /登录态已失效/.test(error.message),
  );
});

test("does not report a 2xx check-in as claimed when the task stays open", async () => {
  const fetchImpl = async (url) => {
    if (url === CROLI_OPS_CHECKIN_URL) {
      return jsonResponse({ alreadyCheckedIn: false, creditsAwarded: 0 });
    }
    return jsonResponse(home());
  };

  const result = await checkinCroliAccount("token", { fetchImpl, env: {} });

  assert.equal(result.outcome, "failed");
  assert.match(result.message, /还没有变成已签到/);
});

test("taskDone accepts milestones as well as task status", () => {
  assert.equal(taskDone({ status: "in_progress", milestones: [] }), false);
  assert.equal(
    taskDone({
      status: "in_progress",
      milestones: [{ index: 0, status: "claimed" }],
    }),
    true,
  );
});

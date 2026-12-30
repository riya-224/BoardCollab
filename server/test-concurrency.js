const { io } = require("socket.io-client");
const { randomUUID } = require("crypto");

const SERVER_URL = "http://localhost:5000";
const TOKEN = process.env.JWT_TOKEN;
const ROOM_ID = process.env.ROOM_ID;

const USER_COUNT = 20;
const TIMEOUT = 15000;

if (!TOKEN || !ROOM_ID) {
  console.error("Missing JWT_TOKEN or ROOM_ID.");
  process.exit(1);
}

const clients = [];
const latencyResults = [];
const receivedEvents = new Set();
const sentElements = [];

const expectedEvents = USER_COUNT * (USER_COUNT - 1);

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function connectClient(index) {
  return new Promise((resolve, reject) => {
    const socket = io(SERVER_URL, {
      auth: { token: TOKEN },
      transports: ["websocket"],
      reconnection: false,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error(`Client ${index} timed out`));
    }, TIMEOUT);

    socket.on("connect", () => {
      clearTimeout(timer);

      socket.emit("join-room", { roomId: ROOM_ID }, (response) => {
        if (!response?.success) {
          socket.disconnect();
          reject(
            new Error(
              `Client ${index} could not join: ${response?.message}`
            )
          );
          return;
        }

        resolve(socket);
      });
    });

    socket.on("connect_error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function runTest() {
  console.log("\n==================================");
  console.log(" BOARD COLLAB - 20 USER TEST");
  console.log("==================================\n");

  try {
    console.log("Connecting 20 simulated clients...");

    const connectionStart = Date.now();

    const connections = await Promise.all(
      Array.from(
        { length: USER_COUNT },
        (_, index) => connectClient(index + 1)
      )
    );

    clients.push(...connections);

    console.log(`Connected clients: ${clients.length}`);
    console.log(
      `Connection time: ${Date.now() - connectionStart} ms`
    );

    // Listen for broadcasts from all clients.
    clients.forEach((socket, clientIndex) => {
      socket.on("element-created", (element) => {
        if (!element?.id) return;

        const key = `${clientIndex}-${element.id}`;

        if (receivedEvents.has(key)) return;

        receivedEvents.add(key);

        const sent = sentElements.find(
          (item) => item.id === element.id
        );

        if (sent) {
          latencyResults.push(Date.now() - sent.sentAt);
        }
      });
    });

    await wait(500);

    console.log("\nSending 20 drawing events...");

    // Every client creates one rectangle.
    for (let index = 0; index < USER_COUNT; index++) {
      const element = {
        id: randomUUID(),
        type: "rectangle",
        x: 100 + index * 10,
        y: 100 + index * 10,
        width: 80,
        height: 60,
        fill: "#4F46E5",
      };

      sentElements.push({
        id: element.id,
        sentAt: Date.now(),
      });

      clients[index].emit(
        "draw-element",
        {
          roomId: ROOM_ID,
          element,
        },
        (response) => {
          if (!response?.success) {
            console.error(
              "Drawing rejected:",
              response?.message
            );
          }
        }
      );
    }

    // Wait for broadcasts.
    const waitStart = Date.now();

    while (
      receivedEvents.size < expectedEvents &&
      Date.now() - waitStart < TIMEOUT
    ) {
      await wait(100);
    }

    const deliveryRate =
      (receivedEvents.size / expectedEvents) * 100;

    console.log("\n==================================");
    console.log(" TEST RESULTS");
    console.log("==================================");

    console.log(`Simulated clients: ${USER_COUNT}`);
    console.log(`Drawing events sent: ${sentElements.length}`);
    console.log(`Expected broadcasts: ${expectedEvents}`);
    console.log(`Received broadcasts: ${receivedEvents.size}`);
    console.log(`Delivery rate: ${deliveryRate.toFixed(2)}%`);

    if (latencyResults.length > 0) {
      const average =
        latencyResults.reduce((a, b) => a + b, 0) /
        latencyResults.length;

      const sorted = [...latencyResults].sort((a, b) => a - b);

      const maximum = Math.max(...latencyResults);

      const p95 = sorted[
        Math.ceil(sorted.length * 0.95) - 1
      ];

      console.log(
        `Average latency: ${average.toFixed(2)} ms`
      );

      console.log(`95th percentile latency: ${p95} ms`);
      console.log(`Maximum latency: ${maximum} ms`);

    } else {
      console.log("No latency measurements recorded.");
    }

    console.log("==================================\n");

    // Delete the test elements.
    console.log("Cleaning up test drawings...");

    await Promise.all(
      sentElements.map(
        ({ id }) =>
          new Promise((resolve) => {
            clients[0].emit(
              "element-deleted",
              {
                roomId: ROOM_ID,
                elementId: id,
              },
              () => resolve()
            );

            setTimeout(resolve, 3000);
          })
      )
    );

    console.log("Cleanup completed.");

  } catch (error) {
    console.error("\nTEST FAILED:", error.message);

  } finally {
    clients.forEach((socket) => socket.disconnect());

    console.log("All simulated clients disconnected.");
  }
}

runTest();
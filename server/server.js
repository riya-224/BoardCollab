require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");

const connectDB = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const roomRoutes = require("./routes/roomRoutes");

const User = require("./models/User");
const Session = require("./models/Session");

// ==========================================
// BATCHED MONGODB WRITES
// ==========================================

// Pending drawing elements waiting to be saved.
const pendingElementWrites = new Map();

// Tracks active database writes for each room.
const activeFlushes = new Map();

// Save pending drawing elements to MongoDB.
async function flushPendingWrites(roomId) {
  // Wait if another database write is already running.
  const existingFlush = activeFlushes.get(roomId);

  if (existingFlush) {
    await existingFlush;
  }

  const batch = pendingElementWrites.get(roomId) || [];

  if (batch.length === 0) {
    return;
  }

  // Remove this batch from the queue before saving.
  pendingElementWrites.delete(roomId);

  const flushPromise = (async () => {
    const result = await Session.updateOne(
      { roomId },
      {
        $push: {
          elements: {
            $each: batch,
          },
        },
        $set: {
          lastUpdated: new Date(),
        },
      }
    );

    if (!result.matchedCount) {
      throw new Error(
        `Room ${roomId} not found during batch save`
      );
    }

    console.log(
      `Batch saved: ${batch.length} elements in room ${roomId}`
    );
  })();

  activeFlushes.set(roomId, flushPromise);

  try {
    await flushPromise;

  } catch (error) {
    console.error("Batch save error:", error.message);

    // Restore failed elements so they can be retried.
    const pending = pendingElementWrites.get(roomId) || [];

    pendingElementWrites.set(
      roomId,
      [...batch, ...pending]
    );

    throw error;

  } finally {
    if (activeFlushes.get(roomId) === flushPromise) {
      activeFlushes.delete(roomId);
    }
  }

  // If another batch accumulated during the save,
  // immediately save it when it reaches 100 elements.
  if (
    (pendingElementWrites.get(roomId) || []).length >= 100
  ) {
    await flushPendingWrites(roomId);
  }
}

// Add a new drawing element to the queue.
function queueElementWrite(roomId, elementData) {
  const pending = pendingElementWrites.get(roomId) || [];

  pending.push(elementData);

  pendingElementWrites.set(roomId, pending);

  // Save immediately when 100 elements are queued.
  if (pending.length >= 100) {
    flushPendingWrites(roomId).catch((error) => {
      console.error(
        "Automatic batch save failed:",
        error.message
      );
    });
  }
}

// Automatically save pending elements every five seconds.
const batchFlushTimer = setInterval(() => {
  for (const roomId of pendingElementWrites.keys()) {
    flushPendingWrites(roomId).catch((error) => {
      console.error(
        "Scheduled batch save failed:",
        error.message
      );
    });
  }
}, 5000);

// Allow the process to exit normally.
if (typeof batchFlushTimer.unref === "function") {
  batchFlushTimer.unref();
}

// ==========================================
// SERVER SETUP
// ==========================================

const app = express();
const httpServer = http.createServer(app);

// ==========================================
// SERVER-SIDE LOGICAL CLOCK
// ==========================================

let logicalClock = Date.now();

const getNextLogicalClock = () => {
  logicalClock = Math.max(
    logicalClock + 1,
    Date.now()
  );

  return logicalClock;
};

// ==========================================
// MIDDLEWARE
// ==========================================

app.use(
  cors({
    origin: "http://localhost:5173",
    credentials: true,
  })
);

app.use(express.json());

// ==========================================
// API ROUTES
// ==========================================

app.use("/api/auth", authRoutes);
app.use("/api/rooms", roomRoutes);

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "BoardCollab backend is running!",
  });
});

// ==========================================
// SOCKET.IO SETUP
// ==========================================

const io = new Server(httpServer, {
  cors: {
    origin: "http://localhost:5173",
    methods: ["GET", "POST"],
    credentials: true,
  },

  // Socket.IO built-in heartbeat.
  pingInterval: 30000,
  pingTimeout: 20000,
});

// ==========================================
// SOCKET AUTHENTICATION
// ==========================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("Authentication required"));
    }

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET
    );

    const user = await User.findById(decoded.userId);

    if (!user) {
      return next(new Error("User not found"));
    }

    socket.user = user;

    next();

  } catch (error) {
    next(new Error("Invalid or expired token"));
  }
});

// ==========================================
// CONNECTED USERS
// ==========================================

io.on("connection", (socket) => {
  console.log(
    "Authenticated user connected:",
    socket.user.name
  );

  // ========================================
  // JOIN ROOM
  // ========================================

  socket.on("join-room", async ({ roomId }, callback) => {
    const reply =
      typeof callback === "function" ? callback : () => {};

    try {
      // Save pending drawings before loading room data.
      await flushPendingWrites(roomId);

      const session = await Session.findOne({ roomId });

      if (!session) {
        return reply({
          success: false,
          message: "Room not found",
        });
      }

      const userId = socket.user._id.toString();

      const isOwner =
        session.owner.toString() === userId;

      const isMember = session.users.some(
        (participant) =>
          participant.userId?.toString() === userId
      );

      if (!session.isPublic && !isOwner && !isMember) {
        return reply({
          success: false,
          message: "You do not have access to this room",
        });
      }

      if (!isMember) {
        session.users.push({
          userId: socket.user._id,
        });

        await session.save();
      }

      socket.join(roomId);

      console.log(
        `${socket.user.name} joined room ${roomId}`
      );

      reply({
        success: true,
        roomId,
        elements: session.elements.map(
          (item) => item.data
        ),
        participantCount: session.users.length,
      });

      socket.to(roomId).emit("user-joined", {
        userId,
        name: socket.user.name,
      });

    } catch (error) {
      console.error("Join room error:", error.message);

      reply({
        success: false,
        message: "Could not join room",
      });
    }
  });

  // ========================================
  // DRAW NEW ELEMENT
  // ========================================

  socket.on(
    "draw-element",
    async ({ roomId, element }, callback) => {
      const reply =
        typeof callback === "function" ? callback : () => {};

      try {
        if (!socket.rooms.has(roomId)) {
          return reply({
            success: false,
            message: "Join the room first",
          });
        }

        const validTypes = [
          "stroke",
          "rectangle",
          "circle",
          "text",
        ];

        if (
          !element ||
          typeof element !== "object" ||
          !element.id ||
          !validTypes.includes(element.type)
        ) {
          return reply({
            success: false,
            message: "Invalid drawing element",
          });
        }

        const clock = getNextLogicalClock();
        const actorId = socket.id;

        const savedElement = {
          ...element,
          clock,
          actorId,
        };

        // Prepare the MongoDB document.
        const savedElementData = {
          elementId: element.id,
          type: element.type,
          data: savedElement,
          createdBy: socket.user._id,
          version: 1,
          clock,
          actorId,
        };

        // Queue the element instead of writing immediately.
        queueElementWrite(roomId, savedElementData);

        // Broadcast immediately to other collaborators.
        socket.to(roomId).emit(
          "element-created",
          savedElement
        );

        reply({
          success: true,
          queued: true,
          clock,
        });

      } catch (error) {
        console.error(
          "Draw event error:",
          error.message
        );

        reply({
          success: false,
          message: "Could not save drawing",
        });
      }
    }
  );

  // ========================================
  // UPDATE ELEMENT - CONFLICT RESOLUTION
  // ========================================

  socket.on(
    "update-element",
    async ({ roomId, element }, callback) => {
      const reply =
        typeof callback === "function" ? callback : () => {};

      try {
        if (
          !socket.rooms.has(roomId) ||
          !element?.id
        ) {
          return reply({
            success: false,
            message: "Invalid room or element",
          });
        }

        // Ensure newly drawn elements exist in MongoDB first.
        await flushPendingWrites(roomId);

        const clock = getNextLogicalClock();
        const actorId = socket.id;

        const updatedElement = {
          ...element,
          clock,
          actorId,
        };

        // Atomically accept only a newer update.
        const result = await Session.updateOne(
          {
            roomId,
            elements: {
              $elemMatch: {
                elementId: element.id,
                $or: [
                  {
                    clock: { $lt: clock },
                  },
                  {
                    clock: clock,
                    actorId: { $lt: actorId },
                  },
                  {
                    clock: { $exists: false },
                  },
                ],
              },
            },
          },
          {
            $set: {
              "elements.$.data": updatedElement,
              "elements.$.clock": clock,
              "elements.$.actorId": actorId,
              lastUpdated: new Date(),
            },
            $inc: {
              "elements.$.version": 1,
            },
          }
        );

        if (result.modifiedCount > 0) {
          socket.to(roomId).emit(
            "element-updated",
            updatedElement
          );

          return reply({
            success: true,
            accepted: true,
            clock,
          });
        }

        // Retrieve the currently accepted version.
        const session = await Session.findOne({
          roomId,
        }).select("elements");

        const currentElement = session?.elements.find(
          (item) => item.elementId === element.id
        );

        if (!currentElement) {
          return reply({
            success: false,
            message: "Element not found",
          });
        }

        // Restore the accepted version on the sender.
        socket.emit(
          "element-updated",
          currentElement.data
        );

        reply({
          success: true,
          accepted: false,
          message: "A newer update already exists.",
        });

      } catch (error) {
        console.error(
          "Update event error:",
          error.message
        );

        reply({
          success: false,
          message: "Could not update element",
        });
      }
    }
  );

  // ========================================
  // CRDT-STYLE CONCURRENT ELEMENT MOVEMENT
  // ========================================

  socket.on(
    "move-element",
    async ({ roomId, elementId, dx, dy, operationId }, callback) => {
      const reply =
        typeof callback === "function" ? callback : () => {};

      try {
        if (
          !socket.rooms.has(roomId) ||
          !elementId ||
          !operationId ||
          typeof operationId !== "string" ||
          !Number.isFinite(dx) ||
          !Number.isFinite(dy)
        ) {
          return reply({
            success: false,
            message: "Invalid movement operation",
          });
        }

        // Ensure a newly drawn element has been saved
        // before trying to move it in MongoDB.
        await flushPendingWrites(roomId);

        console.log("MOVEMENT RECEIVED BY SERVER:", {
          roomId,
          elementId,
          dx,
          dy,
          operationId,
        });

        const clock = getNextLogicalClock();
        const actorId = socket.id;

        // Apply each unique movement exactly once.
        // MongoDB's single-document update is atomic.
        const result = await Session.updateOne(
          {
            roomId,
            elements: {
              $elemMatch: {
                elementId,
                moveOperationIds: { $ne: operationId },
              },
            },
          },
          [
            {
              $set: {
                elements: {
                  $map: {
                    input: "$elements",
                    as: "el",
                    in: {
                      $cond: [
                        { $eq: ["$$el.elementId", elementId] },
                        {
                          $mergeObjects: [
                            "$$el",
                            {
                              data: {
                                $cond: [
                                  { $eq: ["$$el.type", "stroke"] },
                                  {
                                    $mergeObjects: [
                                      "$$el.data",
                                      {
                                        points: {
                                          $map: {
                                            input: {
                                              $range: [
                                                0,
                                                {
                                                  $size: {
                                                    $ifNull: [
                                                      "$$el.data.points",
                                                      [],
                                                    ],
                                                  },
                                                },
                                              ],
                                            },
                                            as: "i",
                                            in: {
                                              $add: [
                                                {
                                                  $arrayElemAt: [
                                                    "$$el.data.points",
                                                    "$$i",
                                                  ],
                                                },
                                                {
                                                  $cond: [
                                                    {
                                                      $eq: [
                                                        { $mod: ["$$i", 2] },
                                                        0,
                                                      ],
                                                    },
                                                    dx,
                                                    dy,
                                                  ],
                                                },
                                              ],
                                            },
                                          },
                                        },
                                        clock,
                                        actorId,
                                      },
                                    ],
                                  },
                                  {
                                    $mergeObjects: [
                                      "$$el.data",
                                      {
                                        x: {
                                          $add: [
                                            { $ifNull: ["$$el.data.x", 0] },
                                            dx,
                                          ],
                                        },
                                        y: {
                                          $add: [
                                            { $ifNull: ["$$el.data.y", 0] },
                                            dy,
                                          ],
                                        },
                                        clock,
                                        actorId,
                                      },
                                    ],
                                  },
                                ],
                              },
                              moveX: {
                                $add: [
                                  { $ifNull: ["$$el.moveX", 0] },
                                  dx,
                                ],
                              },
                              moveY: {
                                $add: [
                                  { $ifNull: ["$$el.moveY", 0] },
                                  dy,
                                ],
                              },
                              moveOperationIds: {
                                $concatArrays: [
                                  {
                                    $ifNull: [
                                      "$$el.moveOperationIds",
                                      [],
                                    ],
                                  },
                                  [operationId],
                                ],
                              },
                              version: {
                                $add: [
                                  { $ifNull: ["$$el.version", 1] },
                                  1,
                                ],
                              },
                              clock,
                              actorId,
                            },
                          ],
                        },
                        "$$el",
                      ],
                    },
                  },
                },
                lastUpdated: new Date(),
              },
            },
          ],
          { updatePipeline: true }
        );

        if (result.modifiedCount === 0) {
          const session = await Session.findOne({ roomId }).select(
            "elements"
          );

          const currentElement = session?.elements.find(
            (item) => item.elementId === elementId
          );

          if (!currentElement) {
            return reply({
              success: false,
              message: "Element not found",
            });
          }

          if (
            currentElement.moveOperationIds?.includes(operationId)
          ) {
            return reply({
              success: true,
              duplicate: true,
            });
          }

          return reply({
            success: false,
            message: "Movement operation was not applied",
          });
        }

        // Other collaborators apply the same movement operation.
        socket.to(roomId).emit("element-moved", {
          elementId,
          dx,
          dy,
          operationId,
          actorId,
          clock,
        });

        reply({
          success: true,
          operationId,
          clock,
        });

      } catch (error) {
        console.error("CRDT movement error:", error);

        reply({
          success: false,
          message: "Could not apply movement operation",
        });
      }
    }
  );

  // ========================================
  // DELETE ELEMENT
  // ========================================

  socket.on(
    "element-deleted",
    async ({ roomId, elementId }, callback) => {
      const reply =
        typeof callback === "function" ? callback : () => {};

      try {
        if (!socket.rooms.has(roomId)) {
          return reply({
            success: false,
            message: "Join the room first",
          });
        }

        // Save pending elements before deleting.
        await flushPendingWrites(roomId);

        await Session.updateOne(
          { roomId },
          {
            $pull: {
              elements: { elementId },
            },
            $set: {
              lastUpdated: new Date(),
            },
          }
        );

        socket.to(roomId).emit(
          "element-deleted",
          { elementId }
        );

        reply({ success: true });

      } catch (error) {
        console.error(
          "Delete event error:",
          error.message
        );

        reply({ success: false });
      }
    }
  );

  // ========================================
  // CLEAR WHITEBOARD
  // ========================================

  socket.on(
    "clear-canvas",
    async ({ roomId }, callback) => {
      const reply =
        typeof callback === "function" ? callback : () => {};

      try {
        if (!socket.rooms.has(roomId)) {
          return reply({
            success: false,
          });
        }

        // Save pending elements before clearing.
        await flushPendingWrites(roomId);

        await Session.updateOne(
          { roomId },
          {
            $set: {
              elements: [],
              lastUpdated: new Date(),
            },
          }
        );

        socket.to(roomId).emit("canvas-cleared");

        reply({ success: true });

      } catch (error) {
        console.error(
          "Clear canvas error:",
          error.message
        );

        reply({ success: false });
      }
    }
  );

  // ========================================
  // DISCONNECT
  // ========================================

  socket.on("disconnect", async () => {
    console.log(
      "User disconnected:",
      socket.user.name
    );

    // Attempt to flush pending writes for rooms
    // this socket was connected to.
    const roomIds = [...socket.rooms].filter(
      (roomId) => roomId !== socket.id
    );

    await Promise.all(
      roomIds.map((roomId) =>
        flushPendingWrites(roomId).catch((error) => {
          console.error(
            `Disconnect flush failed for ${roomId}:`,
            error.message
          );
        })
      )
    );
  });
});

// ==========================================
// START SERVER AFTER DATABASE CONNECTION
// ==========================================

const startServer = async () => {
  try {
    await connectDB();

    const PORT = process.env.PORT || 5000;

    httpServer.listen(PORT, () => {
      console.log(
        `BoardCollab server running on port ${PORT}`
      );
    });

  } catch (error) {
    console.error(
      "Server startup failed:",
      error.message
    );

    process.exit(1);
  }
};

startServer();
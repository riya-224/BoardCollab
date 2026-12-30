
const mongoose = require("mongoose");
// Server-side logical clock for conflict resolution
let logicalClock = Date.now() * 1000;

const getNextLogicalClock = () => {
  logicalClock = Math.max(
    logicalClock + 1,
    Date.now() * 1000
  );

  return logicalClock;
};

const elementSchema = new mongoose.Schema(
  {
    elementId: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: ["stroke", "rectangle", "circle", "text"],
      required: true,
    },
    data: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    version: {
      type: Number,
      default: 1,
    },
    clock: {
      type: Number,
      default: 0,
    },
    actorId: {
      type: String,
      default: "",
    },
    moveX: {
      type: Number,
      default: 0,
    },
    moveY: {
      type: Number,
      default: 0,
    },
    moveOperationIds: {
      type: [String],
      default: [],
    },
  },
  { _id: false }
);

const sessionSchema = new mongoose.Schema(
  {
    roomId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    isPublic: {
      type: Boolean,
      default: false,
    },
    elements: [elementSchema],
    users: [
      {
        userId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        joinedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    lastUpdated: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Session", sessionSchema);

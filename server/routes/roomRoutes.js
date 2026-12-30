
const express = require("express");
const crypto = require("crypto");
const Session = require("../models/Session");
const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();

// CREATE A NEW ROOM
router.post("/", authMiddleware, async (req, res) => {
  try {
    const { isPublic = false } = req.body;

    const roomId = crypto.randomBytes(6).toString("hex");

    const session = await Session.create({
      roomId,
      owner: req.user._id,
      isPublic,
      elements: [],
      users: [{ userId: req.user._id }],
      lastUpdated: new Date(),
    });

    res.status(201).json({
      success: true,
      message: "Room created successfully!",
      room: {
        roomId: session.roomId,
        owner: session.owner,
        isPublic: session.isPublic,
        elements: session.elements,
      },
    });

  } catch (error) {
    console.error("Room creation error:", error.message);

    res.status(500).json({
      success: false,
      message: "Could not create room.",
    });
  }
});

// JOIN AN EXISTING ROOM / FETCH BOARD
router.get("/:id", authMiddleware, async (req, res) => {
  try {
    const session = await Session.findOne({
      roomId: req.params.id,
    }).populate("owner", "name email");

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Room not found.",
      });
    }

    // Add the user if they haven't joined before
    const alreadyJoined = session.users.some(
      (participant) =>
        participant.userId.toString() === req.user._id.toString()
    );

    if (!alreadyJoined) {
      session.users.push({
        userId: req.user._id,
        joinedAt: new Date(),
      });

      await session.save();
    }

    res.status(200).json({
      success: true,
      message: "Room loaded successfully!",
      room: {
        roomId: session.roomId,
        owner: session.owner,
        isPublic: session.isPublic,
        elements: session.elements,
        users: session.users,
        lastUpdated: session.lastUpdated,
      },
    });

  } catch (error) {
    console.error("Room loading error:", error.message);

    res.status(500).json({
      success: false,
      message: "Could not load room.",
    });
  }
});

module.exports = router;

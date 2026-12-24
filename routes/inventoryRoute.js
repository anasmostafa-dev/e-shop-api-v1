const { protect, allowedTo } = require("../controllers/authController");
const { getInventoryStats } = require("../controllers/inventoryController");
const express = require("express");
const router = express.Router();

router
  .route("/stats")
  .get(protect, allowedTo("admin", "manager"), getInventoryStats);

module.exports = router;

const express = require("express");
const { protect, allowedTo } = require("../controllers/authController");
const {
  getSalesReport,
  getDashboardOverview,
} = require("../controllers/reportController");

const router = express.Router();

router.use(protect, allowedTo("admin", "manager"));
router.get("/sales", getSalesReport);
router
  .route("/dashboard")
  .get(protect, allowedTo("admin", "manager"), getDashboardOverview);

module.exports = router;

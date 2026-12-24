const productModel = require("../models/productModel");
const asyncHandler = require("express-async-handler")
// @route   : GET /api/v1/products/inventory-stats
// @desc    : Get inventory KPIs (total, low stock, out of stock, available units, inventory value)
// @access  : protected/admin-manager
exports.getInventoryStats = asyncHandler(async (req, res, next) => {
  const statsResult = await productModel.aggregate([
    {
      $addFields: {
        safeQty: { $max: [0, { $ifNull: ["$quantity", 0] }] },
        basePrice: { $max: [0, { $ifNull: ["$price", 0] }] },
        discountPrice: { $ifNull: ["$priceAfterDiscount", null] },
      },
    },
    {
      $addFields: {
        unitCost: {
          $cond: [
            {
              $and: [
                { $ne: ["$discountPrice", null] },
                { $gt: ["$discountPrice", 0] },
                { $lt: ["$discountPrice", "$basePrice"] },
              ],
            },
            "$discountPrice",
            "$basePrice",
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        totalProducts: { $sum: 1 },
        lowStockProducts: {
          $sum: {
            $cond: [
              {
                $and: [{ $gt: ["$safeQty", 0] }, { $lte: ["$safeQty", 5] }],
              },
              1,
              0,
            ],
          },
        },
        outOfStockProducts: {
          $sum: {
            $cond: [{ $eq: ["$safeQty", 0] }, 1, 0],
          },
        },
        availableUnits: { $sum: "$safeQty" },
        inventoryValue: {
          $sum: { $multiply: ["$safeQty", "$unitCost"] },
        },
      },
    },
  ]);

  const doc = statsResult[0] || {
    totalProducts: 0,
    lowStockProducts: 0,
    outOfStockProducts: 0,
    availableUnits: 0,
    inventoryValue: 0,
  };

  res.status(200).json({
    status: "Success",
    data: {
      totalProducts: doc.totalProducts || 0,
      lowStockProducts: doc.lowStockProducts || 0,
      outOfStockProducts: doc.outOfStockProducts || 0,
      availableUnits: doc.availableUnits || 0,
      inventoryValue: Number(Number(doc.inventoryValue || 0).toFixed(2)),
    },
  });
});

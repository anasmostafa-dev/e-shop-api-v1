const asyncHandler = require("express-async-handler");
const orderModel = require("../models/orderModel");
const productModel = require("../models/productModel");
const ApiError = require("../utils/apiError");
const userModel = require("../models/userModel");

const buildDateMatch = (query) => {
  const { startDate, endDate, range } = query;
  const createdAt = {};

  if (startDate) {
    const parsedStart = new Date(startDate);
    if (Number.isNaN(parsedStart.getTime())) {
      throw new ApiError("Invalid startDate format", 400);
    }
    createdAt.$gte = parsedStart;
  }

  if (endDate) {
    const parsedEnd = new Date(endDate);
    if (Number.isNaN(parsedEnd.getTime())) {
      throw new ApiError("Invalid endDate format", 400);
    }
    parsedEnd.setHours(23, 59, 59, 999);
    createdAt.$lte = parsedEnd;
  }

  if (!startDate && !endDate && range) {
    const now = new Date();
    const daysMap = { "1d": 1, "7d": 7, "14d": 14, "30d": 30, "90d": 90 };
    if (daysMap[range]) {
      const from = new Date(now);
      from.setDate(from.getDate() - daysMap[range]);
      createdAt.$gte = from;
    } else if (range === "thisMonth") {
      createdAt.$gte = new Date(now.getFullYear(), now.getMonth(), 1);
    }
  }

  return Object.keys(createdAt).length > 0 ? { createdAt } : {};
};

const buildReportMatch = (query) => {
  const dateFilter = buildDateMatch(query);
  const match = { ...dateFilter };

  if (query.status && query.status !== "all") {
    const status = query.status === "completed" ? "delivered" : query.status;
    match.status = [
      "pending",
      "processing",
      "shipped",
      "delivered",
      "cancelled",
    ].includes(status)
      ? status
      : undefined;
  }

  if (query.paymentMethod && ["cash", "card"].includes(query.paymentMethod)) {
    match.paymentMethodType = query.paymentMethod;
  }

  if (match.status === undefined) delete match.status;
  return match;
};

const fillDailyChart = (rows, startDate, endDate) => {
  const salesByDate = new Map(
    rows.map((row) => [
      row._id,
      {
        sales: Number(Number(row.sales || 0).toFixed(2)),
        ordersCount: row.ordersCount || 0,
      },
    ]),
  );

  const result = [];
  const cursor = new Date(startDate);
  cursor.setHours(0, 0, 0, 0);
  const last = new Date(endDate);
  last.setHours(23, 59, 59, 999);

  while (cursor <= last) {
    const date = [
      cursor.getFullYear(),
      String(cursor.getMonth() + 1).padStart(2, "0"),
      String(cursor.getDate()).padStart(2, "0"),
    ].join("-");
    result.push({
      date,
      ...(salesByDate.get(date) || { sales: 0, ordersCount: 0 }),
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  return result;
};

// @route   : GET /api/v1/reports/sales
// @desc    : Aggregated sales report (KPIs, chart, top products, payment methods, details)
// @access  : protected/admin-manager
exports.getSalesReport = asyncHandler(async (req, res, next) => {
  const dateFilter = buildDateMatch(req.query);
  const reportMatch = buildReportMatch(req.query);

  // الطلبات الفعلية غير الملغاة لحساب الإيرادات والمنتجات المباعة
  const activeOrdersMatch = {
    ...reportMatch,
    ...(reportMatch.status ? {} : { status: { $ne: "cancelled" } }),
  };

  // الرسم البياني الافتراضي يعرض آخر 7 أيام
  const chartEndDate = dateFilter.createdAt?.$lte
    ? new Date(dateFilter.createdAt.$lte)
    : new Date();
  const chartStartDate = (() => {
    if (req.query.startDate && dateFilter.createdAt?.$gte) {
      return new Date(dateFilter.createdAt.$gte);
    }
    if (req.query.endDate && dateFilter.createdAt?.$gte) {
      return new Date(dateFilter.createdAt.$gte);
    }
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - 6);
    return d;
  })();

  const chartMatch = {
    ...(reportMatch.status
      ? { status: reportMatch.status }
      : { status: { $ne: "cancelled" } }),
    ...(reportMatch.paymentMethodType
      ? { paymentMethodType: reportMatch.paymentMethodType }
      : {}),
    createdAt: {
      $gte: chartStartDate,
      $lte: chartEndDate,
    },
  };

  const [kpisAgg, chartAgg, topProductsAgg, paymentAgg, recentOrdersDocs] =
    await Promise.all([
      // 1. KPIs الأساسية
      orderModel.aggregate([
        { $match: activeOrdersMatch },
        {
          $project: {
            totalOrderPrice: { $ifNull: ["$totalOrderPrice", 0] },
            orderItemsQty: {
              $sum: {
                $map: {
                  input: { $ifNull: ["$cartItems", []] },
                  as: "item",
                  in: {
                    $ifNull: [
                      "$$item.quantity",
                      { $ifNull: ["$$item.qty", 1] },
                    ],
                  },
                },
              },
            },
          },
        },
        {
          $group: {
            _id: null,
            totalSales: { $sum: "$totalOrderPrice" },
            ordersCount: { $sum: 1 },
            soldUnits: { $sum: "$orderItemsQty" },
          },
        },
      ]),

      // 2. الرسم البياني اليومي للمبيعات
      orderModel.aggregate([
        { $match: chartMatch },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: "Africa/Cairo",
              },
            },
            sales: { $sum: { $ifNull: ["$totalOrderPrice", 0] } },
            ordersCount: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),

      // 3. المنتجات الأكثر مبيعاً (حتى Top 10)
      orderModel.aggregate([
        { $match: activeOrdersMatch },
        { $unwind: "$cartItems" },
        {
          $group: {
            _id: "$cartItems.product",
            soldQuantity: { $sum: { $ifNull: ["$cartItems.quantity", 0] } },
            revenue: {
              $sum: {
                $multiply: [
                  { $ifNull: ["$cartItems.quantity", 0] },
                  { $ifNull: ["$cartItems.price", 0] },
                ],
              },
            },
          },
        },
        { $sort: { soldQuantity: -1, revenue: -1 } },
        { $limit: 50 },
        {
          $lookup: {
            from: productModel.collection.name,
            localField: "_id",
            foreignField: "_id",
            as: "productDoc",
          },
        },
        { $unwind: { path: "$productDoc", preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: "categories",
            localField: "productDoc.category",
            foreignField: "_id",
            as: "categoryDoc",
          },
        },
        { $unwind: { path: "$categoryDoc", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            title: { $ifNull: ["$productDoc.title", "منتج محذوف"] },
            categoryName: { $ifNull: ["$categoryDoc.name", "عام"] },
            imageCover: { $ifNull: ["$productDoc.coverImage", null] },
            soldQuantity: 1,
            revenue: { $round: ["$revenue", 2] },
          },
        },
      ]),

      // 4. مقارنة طرق الدفع (Card vs Cash)
      orderModel.aggregate([
        { $match: activeOrdersMatch },
        {
          $group: {
            _id: { $ifNull: ["$paymentMethodType", "cash"] },
            count: { $sum: 1 },
            amount: { $sum: { $ifNull: ["$totalOrderPrice", 0] } },
          },
        },
      ]),

      // 5. جدول تفاصيل المبيعات الفردية
      orderModel
        .find(
          reportMatch.status
            ? reportMatch
            : {
                ...reportMatch,
                status: { $ne: "cancelled" },
              },
        )
        .sort({ createdAt: -1 })
        .limit(20)
        .populate({ path: "user", select: "name phone email" })
        .lean(),
    ]);

  const kpiDoc = kpisAgg[0] || { totalSales: 0, ordersCount: 0, soldUnits: 0 };
  const totalSales = Number(Number(kpiDoc.totalSales || 0).toFixed(2));
  const ordersCount = kpiDoc.ordersCount || 0;
  const soldUnits = kpiDoc.soldUnits || 0;
  const avgOrderValue =
    ordersCount > 0 ? Number((totalSales / ordersCount).toFixed(2)) : 0;

  // تجهيز مقارنة طرق الدفع بنسب مئوية
  const methodTotals = {
    card: { count: 0, amount: 0 },
    cash: { count: 0, amount: 0 },
  };
  for (const row of paymentAgg) {
    const key = row._id === "card" ? "card" : "cash";
    methodTotals[key] = {
      count: row.count || 0,
      amount: Number(Number(row.amount || 0).toFixed(2)),
    };
  }
  const totalMethodCount = methodTotals.card.count + methodTotals.cash.count;
  const paymentMethods = {
    card: {
      ...methodTotals.card,
      percentage:
        totalMethodCount > 0
          ? Math.round((methodTotals.card.count / totalMethodCount) * 100)
          : 0,
    },
    cash: {
      ...methodTotals.cash,
      percentage:
        totalMethodCount > 0
          ? Math.round((methodTotals.cash.count / totalMethodCount) * 100)
          : 0,
    },
  };

  // تنسيق صفوف جدول التفاصيل (مع مراعاة الخصم إن وُجد في الموديل)
  const salesDetails = recentOrdersDocs.map((order, idx) => {
    const itemsCount = Array.isArray(order.cartItems)
      ? order.cartItems.reduce(
          (sum, item) => sum + Number(item.quantity || 0),
          0,
        )
      : 0;
    const netAmount = Number(order.totalOrderPrice || 0);
    const discountAmount = Number(order.discountAmount || order.discount || 0);
    const subtotal = Number(
      order.subtotal || order.totalCartPrice || netAmount + discountAmount,
    );

    return {
      _id: order._id,
      orderNumber:
        order.orderNumber ||
        `ORD-${String(order._id).slice(-4).toUpperCase()}-${idx + 1}`,
      createdAt: order.createdAt,
      customerName:
        order.user?.name || order.shippingAddress?.fullName || "عميل",
      itemsCount,
      paymentMethodType: order.paymentMethodType || "cash",
      subtotal: Number(subtotal.toFixed(2)),
      discount: Number(discountAmount.toFixed(2)),
      netAmount: Number(netAmount.toFixed(2)),
      status: order.status || "pending",
      isPaid: Boolean(order.isPaid),
    };
  });

  res.status(200).json({
    status: "Success",
    data: {
      kpis: {
        totalSales,
        ordersCount,
        avgOrderValue,
        soldUnits,
      },
      salesChart: fillDailyChart(chartAgg, chartStartDate, chartEndDate),
      topProducts: topProductsAgg,
      paymentMethods,
      salesDetails,
    },
  });
});

// @route   : GET /api/v1/reports/dashboard
// @desc    : Get unified KPIs for Admin Dashboard
// @access  : protected/admin-manager
exports.getDashboardOverview = asyncHandler(async (req, res, next) => {
  const [activeCustomersCount, inventoryAgg, ordersAgg] = await Promise.all([
    userModel.countDocuments({
      role: "user",
      isActive: { $ne: false },
    }),
    productModel.aggregate([
      {
        $addFields: {
          safeQty: { $max: [0, { $ifNull: ["$quantity", 0] }] },
        },
      },
      {
        $group: {
          _id: null,
          productsInStock: { $sum: 1 },
          lowStockCount: {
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
        },
      },
    ]),
    orderModel
      ? orderModel.aggregate([
          {
            $match: {
              status: { $nin: ["cancelled", "canceled", "refunded"] },
            },
          },
          {
            $group: {
              _id: null,
              totalSales: { $sum: { $ifNull: ["$totalOrderPrice", 0] } },
              ordersCount: { $sum: 1 },
            },
          },
        ])
      : Promise.resolve([]),
  ]);

  const inv = inventoryAgg[0] || { productsInStock: 0, lowStockCount: 0 };
  const ord = ordersAgg[0] || { totalSales: 0, ordersCount: 0 };

  const totalSales = Number(Number(ord.totalSales || 0).toFixed(2));
  const ordersCount = ord.ordersCount || 0;
  const avgOrderValue =
    ordersCount > 0 ? Number((totalSales / ordersCount).toFixed(2)) : 0;

  res.status(200).json({
    status: "Success",
    data: {
      totalSales,
      ordersCount,
      activeCustomersCount: activeCustomersCount || 0,
      avgOrderValue,
      productsInStock: inv.productsInStock || 0,
      lowStockCount: inv.lowStockCount || 0,
    },
  });
});

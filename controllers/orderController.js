const stripe = require("stripe")(process.env.STRIPE_SECRET);
const asyncHandler = require("express-async-handler");
const cartModel = require("../models/cartModel");
const orderModel = require("../models/orderModel");
const productModel = require("../models/productModel");
const userModel = require("../models/userModel");
const factory = require("./factoryHandler");
const ApiError = require("../utils/apiError");

// helper function to process shipping address
const getShippingAddress = async (req) => {
  const addressId = req.body?.addressId || req.query?.addressId;
  const shippingAddressFromInput =
    req.body?.shippingAddress ||
    (req.query?.details || req.query?.city || req.query?.phone
      ? {
          details: req.query.details,
          phone: req.query.phone,
          city: req.query.city,
          postalCode: req.query.postalCode || "",
        }
      : null);

  if (addressId) {
    const user = await userModel.findById(req.user._id);
    const userAddress = user?.addresses?.find(
      (addr) => addr._id.toString() === addressId.toString(),
    );

    if (!userAddress) {
      throw new ApiError("Address not found in your saved addresses", 404);
    }

    return {
      details: userAddress.details,
      phone: userAddress.phone,
      city: userAddress.city,
      postalCode: userAddress.postalCode,
    };
  }

  if (shippingAddressFromInput) {
    return shippingAddressFromInput;
  }

  throw new ApiError("Please provide a shipping address or addressId", 400);
};

// helper function to create order from cart
const createOrderFromCart = async ({
  userId,
  cart,
  shippingAddress,
  totalOrderPrice,
  paymentMethodType = "cash",
  isPaid = false,
  paidAt,
}) => {
  // Create order
  const order = await orderModel.create({
    user: userId,
    cartItems: cart.cartItems,
    shippingAddress,
    totalOrderPrice,
    paymentMethodType,
    isPaid,
    paidAt,
  });

  // 4- After creating order, decrement product quantity, increament product sold
  if (order) {
    const bulkOptions = cart.cartItems.map((item) => ({
      updateOne: {
        filter: { _id: item.product, quantity: { $gte: item.quantity } },
        update: { $inc: { quantity: -item.quantity, sold: +item.quantity } },
      },
    }));

    await productModel.bulkWrite(bulkOptions, {});

    // 5- Clear cart depend on cartId
    await cartModel.findByIdAndDelete(cart._id);
  }

  return order;
};

// @route  : POST /api/v1/orders/:cartId
// @desc   : Create cash order
// @access : protection/user
exports.createCashOrder = asyncHandler(async (req, res, next) => {
  // App settings
  const taxPrice = 0;
  const shippingPrice = 0;

  // 1- Get cart depend on cartId
  const cart = await cartModel.findOne({
    _id: req.params.cartId,
    user: req.user._id,
  });

  if (!cart || cart.cartItems.length === 0) {
    return next(new ApiError("There is no cart for this user", 404));
  }
  // 2- Get total cart price depend on cart price
  const cartPrice = cart.totalPriceAfterDiscount ?? cart.totalCartPrice;

  const totalOrderPrice = cartPrice + taxPrice + shippingPrice;

  // 3- Create order default payment method type : cash, support address sended (body, addressId)

  const shippingAddress = await getShippingAddress(req);

  const order = await createOrderFromCart({
    userId: req.user._id,
    cart,
    shippingAddress,
    totalOrderPrice,
  });

  res.status(201).json({ status: "Success", data: order });
});

// middleware helped filteration get all orders based on userId
exports.filterOrderForLoggedUser = (req, res, next) => {
  if (req.user.role === "user") {
    req.filterObj = { user: req.user._id };
  }
  next();
};
// @route  : GET /api/v1/orders
// @desc   : Get all orders (admin), get orders based on user.id
// @access : protection/user-admin-manager
exports.getAllOrders = factory.getAll(orderModel);

// @route  : GET /api/v1/orders/:id
// @desc   : Get specific order , verify this order is belong to req.user._id
// @access : protection/user-admin-manager
exports.getSpecificOrder = factory.getOne(orderModel);

// @route  : PUT /api/v1/orders/:id/pay
// @desc   : Update order status paid
// @access : protection/admin-manager
exports.updateOrderIsPaid = asyncHandler(async (req, res, next) => {
  const { id } = req.params;
  const order = await orderModel.findById(id);
  if (!order) {
    return next(new ApiError(`There is no order for this id: ${id}`, 404));
  }

  order.isPaid = true;
  order.paidAt = Date.now();

  const updatedOrder = await order.save();

  res.status(200).json({ status: "Success", data: updatedOrder });
});

// @route   : PUT /api/v1/orders/:id/status
// @desc    : Update order status (Admin/Manager)
// @access  : protection/admin-manager
exports.updateOrderStatus = asyncHandler(async (req, res, next) => {
  const { status } = req.body;
  const { id } = req.params;

  const order = await orderModel.findById(id);
  if (!order) {
    return next(new ApiError(`There is no order for this id: ${id}`, 404));
  }

  if (order.status === "cancelled") {
    return next(new ApiError("Cannot change status of a cancelled order", 400));
  }
  order.status = status;

  if (status === "delivered") {
    order.isDelivered = true;
    order.deliveredAt = Date.now();
  }

  const updatedOrder = await order.save();
  res.status(200).json({ status: "Success", data: updatedOrder });
});

// @route   : PUT /api/v1/orders/:id/cancel
// @desc    : Cancel order by logged user
// @access  : protection/user-admin-manager
exports.cancelOrder = asyncHandler(async (req, res, next) => {
  const { id } = req.params;

  // 1- filteration for check if user, cancle your order
  let filter = { _id: id };
  if (req.user.role === "user") {
    filter = { _id: id, user: req.user._id };
  }

  const order = await orderModel.findOne(filter);
  if (!order) {
    return next(new ApiError(`No order found with this id: ${id}`, 404));
  }

  if (["shipped", "delivered", "cancelled"].includes(order.status)) {
    return next(
      new ApiError(
        `Cannot cancel order after it has been ${order.status}`,
        400,
      ),
    );
  }

  // 2- Increment product quantity & decrement product sold in database
  const bulkOptions = order.cartItems.map((item) => ({
    updateOne: {
      filter: { _id: item.product },
      update: { $inc: { quantity: +item.quantity, sold: -item.quantity } },
    },
  }));
  await productModel.bulkWrite(bulkOptions, {});

  order.status = "cancelled";

  const updatedOrder = await order.save();
  res.status(200).json({
    status: "Success",
    message: "Order cancelled successfully",
    data: updatedOrder,
  });
});

// @route   : GET /api/v1/orders/checkout-session/:cartId
// @desc    : Get checkout session from stripe and send session it as response
// @access  : protection/user
exports.checkoutSession = asyncHandler(async (req, res, next) => {
  // App settings
  const taxPrice = 0;
  const shippingPrice = 0;

  // 1- Get cart depend on cartId
  const cart = await cartModel.findOne({
    _id: req.params.cartId,
    user: req.user._id,
  });

  if (!cart || cart.cartItems.length === 0) {
    return next(new ApiError("There is no cart for this user", 404));
  }

  // 2- Get shipping address
  const shippingAddress = await getShippingAddress(req);

  // 3- Get total cart price depend on cart price
  const cartPrice = cart.totalPriceAfterDiscount ?? cart.totalCartPrice;

  const totalOrderPrice = cartPrice + taxPrice + shippingPrice;

  // 4- Create stripe checkout session
  const session = await stripe.checkout.sessions.create({
    line_items: [
      {
        price_data: {
          currency: "egp",
          unit_amount: Math.round(totalOrderPrice * 100),
          product_data: {
            name: `Order for ${req.user.name}`,
          },
        },
        quantity: 1,
      },
    ],
    mode: "payment",
    success_url: `${req.protocol}://${req.get("host")}/account/orders`,
    cancel_url: `${req.protocol}://${req.get("host")}/cart`,
    customer_email: req.user.email,
    client_reference_id: req.params.cartId,
    metadata: {
      details: shippingAddress.details,
      phone: shippingAddress.phone,
      city: shippingAddress.city,
      postalCode: shippingAddress.postalCode || "",
    },
  });

  res.status(200).json({ status: "Success", session });
});

const createCardOrder = async (session) => {
  const cartId = session.client_reference_id;
  const totalPrice = session.amount_total / 100;
  const shippingAddress = session.metadata;

  // Get data from DB
  const cart = await cartModel.findById(cartId);
  const user = await userModel.findOne({ email: session.customer_email });

  // Check cart, user if not exist
  if (!cart || !user) {
    console.error("Cart or User not found for Webhook order creation.");
    return;
  }
  // Create order payment method type : card, support address sended (body, addressId)
  return await createOrderFromCart({
    userId: user._id,
    cart,
    shippingAddress,
    totalOrderPrice: totalPrice,
    paymentMethodType: "card",
    isPaid: true,
    paidAt: Date.now(),
  });
};
// @route   : POST /webhook-checkout
// @desc    : This webhook will run stripe payment success paid
// @access  : protection/user
exports.webhookCheckout = asyncHandler(async (req, res, next) => {
  const sig = req.headers["stripe-signature"];
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;

    // Create order
    await createCardOrder(session);
  }
  res.status(200).json({ received: true });
});

// @route   : GET /api/v1/orders/stats
// @desc    : Get orders KPIs & statistics (Admin/Manager)
// @access  : protected/admin-manager
exports.getOrdersStats = asyncHandler(async (req, res, next) => {
  const statsResult = await orderModel.aggregate([
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              activeRevenue: {
                $sum: {
                  $cond: [
                    { $ne: ["$status", "cancelled"] },
                    { $ifNull: ["$totalOrderPrice", 0] },
                    0,
                  ],
                },
              },
              paidRevenue: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ["$isPaid", true] },
                        { $ne: ["$status", "cancelled"] },
                      ],
                    },
                    { $ifNull: ["$totalOrderPrice", 0] },
                    0,
                  ],
                },
              },
              paidOrdersCount: {
                $sum: {
                  $cond: [{ $eq: ["$isPaid", true] }, 1, 0],
                },
              },
            },
          },
        ],
        statusCounts: [
          {
            $group: {
              _id: "$status",
              count: { $sum: 1 },
            },
          },
        ],
      },
    },
  ]);

  const summaryDoc = statsResult[0]?.summary?.[0] || {
    totalOrders: 0,
    activeRevenue: 0,
    paidRevenue: 0,
    paidOrdersCount: 0,
  };

  const statusMap = {
    pending: 0,
    processing: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
  };

  for (const item of statsResult[0]?.statusCounts || []) {
    if (item._id && Object.prototype.hasOwnProperty.call(statusMap, item._id)) {
      statusMap[item._id] = item.count;
    }
  }

  const nonCancelledCount = Math.max(
    0,
    summaryDoc.totalOrders - statusMap.cancelled,
  );
  const avgOrderValue =
    nonCancelledCount > 0 ? summaryDoc.activeRevenue / nonCancelledCount : 0;

  res.status(200).json({
    status: "Success",
    data: {
      totalOrders: summaryDoc.totalOrders,
      activeRevenue: Number(summaryDoc.activeRevenue.toFixed(2)),
      paidRevenue: Number(summaryDoc.paidRevenue.toFixed(2)),
      paidOrdersCount: summaryDoc.paidOrdersCount,
      avgOrderValue: Number(avgOrderValue.toFixed(2)),
      byStatus: statusMap,
    },
  });
});

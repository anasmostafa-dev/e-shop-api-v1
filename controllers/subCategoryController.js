const productModel = require("../models/productModel");
const SubCategoryModel = require("../models/subCategoryModel");
const factory = require("./factoryHandler");
const asyncHandler = require("express-async-handler");

// @desc   : MW for getAllSubCategories
exports.createFilterObject = (req, res, next) => {
  let filterObject = {};
  if (req.params.categoryId) filterObject = { category: req.params.categoryId };
  req.filterObj = filterObject;

  next();
};

// @route  : POST /api/v1/categories/:categoryId/subcategory
// @desc   : MW for createSubCategory --> Nested Route
// @access : Private
exports.setCategoryidToBody = (req, res, next) => {
  if (!req.body.category) req.body.category = req.params.categoryId;
  next();
};

// @route  : GET /api/v1/subcategories/
// @desc   : Get all subCategories
// @access : Public
exports.getAllSubCategories = factory.getAll(SubCategoryModel);

// @route  : GET /api/v1/subcategories/:id
// @desc   : Get Specific subCategory
// @access : public
exports.getSubCategory = factory.getOne(SubCategoryModel);

// @route  : POST /api/v1/subcategories/
// @desc   : Create subCategory
// @access : Private
exports.createSubCategory = factory.createOne(SubCategoryModel);

// @route  : PUT /api/v1/subcategories/:id
// @desc   : Update specific subCategory
// @access : Private
exports.updateSubCategory = factory.updateOne(SubCategoryModel);

// @route  : DELETE /api/v1/subcategories/:id
// @desc   : Delete specific subCategory
// @access : Private
exports.deleteSubCategory = factory.deleteOne(SubCategoryModel);

// @route   : GET /api/v1/subcategories/stats
// @desc    : Get subcategories KPIs (Admin/Manager)
// @access  : protected/admin-manager
exports.getSubCategoriesStats = asyncHandler(async (req, res, next) => {
  const [subAgg] = await SubCategoryModel.aggregate([
    {
      $group: {
        _id: null,
        totalSubCategories: { $sum: 1 },
        linkedMainCategories: { $addToSet: "$category" },
        subIds: { $push: "$_id" },
      },
    },
    {
      $project: {
        _id: 0,
        totalSubCategories: 1,
        subIds: 1,
        mainCategoriesCount: {
          $size: {
            $filter: {
              input: "$linkedMainCategories",
              as: "catId",
              cond: {
                $and: [
                  { $ne: ["$$catId", null] },
                  { $ne: ["$$catId", undefined] },
                ],
              },
            },
          },
        },
      },
    },
  ]);

  const doc = subAgg || {
    totalSubCategories: 0,
    mainCategoriesCount: 0,
    subIds: [],
  };

  const totalSubCategories = doc.totalSubCategories || 0;
  const mainCategoriesCount = doc.mainCategoriesCount || 0;

  const linkedProducts = doc.subIds?.length
    ? await productModel.countDocuments({
        subcategory: { $in: doc.subIds },
      })
    : 0;

  const avgProductsPerSub =
    totalSubCategories > 0
      ? Math.round(linkedProducts / totalSubCategories)
      : 0;

  res.status(200).json({
    status: "Success",
    data: {
      totalSubCategories,
      mainCategoriesCount,
      linkedProducts,
      avgProductsPerSub,
    },
  });
});

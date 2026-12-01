/**
 * Main core export for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

module.exports = {
    ...require('./localHelpers'),
    ...require('./infractions'),
    ...require('./promotions'),
    ...require('./panels'),
    ...require('./activityChecks'),
    ...require('./reviews'),
    ...require('./duty'),
    ...require('./staffStatus'),
    ...require('./profiles')
};

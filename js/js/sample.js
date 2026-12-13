/* sample.js — invented sample data (English UI, Jira default date format). */
(function (EDC) {
  'use strict';
  EDC.SAMPLE_CSV = [
    'Summary,Issue key,Issue id,Issue Type,Status,Parent,Parent summary,Status Category,Due date,Custom field (Start date)',
    'Checkout redesign,SHOP-1,30001,Epic,In Progress,,,In Progress,20/Dec/26 12:00 AM,01/Dec/26 12:00 AM',
    'Cart page,SHOP-2,30002,Story,Done,30001,Checkout redesign,Done,10/Dec/26 12:00 AM,01/Dec/26 12:00 AM',
    'Payment form,SHOP-3,30003,Story,In Progress,30001,Checkout redesign,In Progress,31/Dec/26 12:00 AM,15/Dec/26 12:00 AM',
    'Order emails,SHOP-4,30004,Epic,To Do,,,To Do,,',
    'Email templates,SHOP-5,30005,Story,To Do,30004,Order emails,To Do,12/Dec/26 12:00 AM,05/Dec/26 12:00 AM',
    'Send on confirm,SHOP-6,30006,Story,To Do,30004,Order emails,To Do,18/Dec/26 12:00 AM,10/Dec/26 12:00 AM',
    'Search filters,SHOP-7,30007,Epic,To Do,,,To Do,31/Dec/26 12:00 AM,01/Dec/26 12:00 AM',
    'Price filter,SHOP-8,30008,Story,To Do,30007,Search filters,To Do,10/Dec/26 12:00 AM,01/Dec/26 12:00 AM',
    'Brand filter,SHOP-9,30009,Story,To Do,30007,Search filters,To Do,,',
  ].join('\n');
})(globalThis.EDC = globalThis.EDC || {});

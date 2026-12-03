{%

'use strict';

import { dispatch } from './lib/app.uc';

global.handle_request = function(env) {
	dispatch(uhttpd, env);
};

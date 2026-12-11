CREATE TABLE `order_traffic` (
	`order_id` text PRIMARY KEY NOT NULL,
	`visit_id` text NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`visit_id`) REFERENCES `traffic_visits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `order_traffic_visit_idx` ON `order_traffic` (`visit_id`);--> statement-breakpoint
CREATE TABLE `traffic_visits` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `traffic_visits_created_at_idx` ON `traffic_visits` (`created_at`);
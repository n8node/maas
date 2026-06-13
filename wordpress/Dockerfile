# syntax=docker/dockerfile:1
FROM wordpress:6-php8.3-apache

RUN curl -fsSL -o /usr/local/bin/wp https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar \
    && chmod +x /usr/local/bin/wp \
    && wp --allow-root --info

# Elementor saves large JSON via admin-ajax.php — keep PHP limits aligned with nginx/MySQL.
RUN printf '%s\n' \
    'memory_limit = 512M' \
    'upload_max_filesize = 128M' \
    'post_max_size = 128M' \
    'max_input_vars = 10000' \
    'max_execution_time = 300' \
    'max_input_time = 300' \
    > /usr/local/etc/php/conf.d/limits.ini

COPY docker-entrypoint-uploads.sh /usr/local/bin/docker-entrypoint-uploads.sh
RUN chmod +x /usr/local/bin/docker-entrypoint-uploads.sh

ENTRYPOINT ["docker-entrypoint-uploads.sh"]
CMD ["apache2-foreground"]

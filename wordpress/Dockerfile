# syntax=docker/dockerfile:1
FROM wordpress:6-php8.3-apache

RUN curl -fsSL -o /usr/local/bin/wp https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar \
    && chmod +x /usr/local/bin/wp \
    && wp --allow-root --info

# WordPress plugin/theme uploads (nginx also needs client_max_body_size).
RUN echo "upload_max_filesize = 64M\npost_max_size = 64M" > /usr/local/etc/php/conf.d/uploads.ini

COPY docker-entrypoint-uploads.sh /usr/local/bin/docker-entrypoint-uploads.sh
RUN chmod +x /usr/local/bin/docker-entrypoint-uploads.sh

ENTRYPOINT ["docker-entrypoint-uploads.sh"]
CMD ["apache2-foreground"]
